use rusqlite::OptionalExtension;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::net::{IpAddr, SocketAddr, ToSocketAddrs};
use std::time::Duration;

use crate::db::documents::AiSettings;
use crate::db::DbState;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyHttpRequest {
    pub url: String,
    pub method: Option<String>,
    pub headers: Option<HashMap<String, String>>,
    pub body: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyHttpResponse {
    pub status: u16,
    pub ok: bool,
    pub body: String,
}

fn normalize_host_str(host: &str) -> String {
    host.trim()
        .trim_start_matches('[')
        .trim_end_matches(']')
        .to_ascii_lowercase()
}

fn is_forbidden_ipv4(v4: std::net::Ipv4Addr, allowlisted: bool) -> bool {
    let octets = v4.octets();
    // Always forbid unspecified (0.0.0.0/8), multicast (224.0.0.0/4),
    // link-local (169.254.0.0/16), and broadcast (255.255.255.255).
    if v4.is_unspecified()
        || octets[0] == 0
        || v4.is_multicast()
        || v4.is_link_local()
        || v4.is_broadcast()
    {
        return true;
    }
    // Forbid loopback (127.0.0.0/8), RFC1918 private, and CGNAT (100.64.0.0/10) unless allowlisted.
    let is_cgnat = octets[0] == 100 && (octets[1] & 0xc0) == 64;
    if v4.is_loopback() || v4.is_private() || is_cgnat {
        return !allowlisted;
    }
    false
}

/// Returns `true` if `ip` must be blocked for outbound proxy requests.
/// Unspecified, multicast, and link-local addresses (including IPv4-mapped IPv6 forms)
/// are always forbidden; loopback, private, and CGNAT addresses are allowed only when
/// `allowlisted` is true (i.e. the target host matches a user-configured endpoint).
pub(crate) fn is_forbidden_ip(ip: IpAddr, allowlisted: bool) -> bool {
    match ip {
        IpAddr::V4(v4) => is_forbidden_ipv4(v4, allowlisted),
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return is_forbidden_ipv4(v4, allowlisted);
            }
            let segs = v6.segments();
            if segs[0] == 0
                && segs[1] == 0
                && segs[2] == 0
                && segs[3] == 0
                && segs[4] == 0
                && segs[5] == 0
            {
                if v6.is_unspecified() {
                    return true;
                }
                if v6.is_loopback() {
                    return !allowlisted;
                }
                let v4 = std::net::Ipv4Addr::new(
                    (segs[6] >> 8) as u8,
                    segs[6] as u8,
                    (segs[7] >> 8) as u8,
                    segs[7] as u8,
                );
                return is_forbidden_ipv4(v4, allowlisted);
            }
            if v6.is_unspecified() || v6.is_multicast() || (segs[0] & 0xffc0) == 0xfe80 {
                return true;
            }
            if v6.is_loopback() || (segs[0] & 0xfe00) == 0xfc00 {
                return !allowlisted;
            }
            false
        }
    }
}

fn collect_allowlisted_hosts(db: &DbState) -> Vec<String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let json: Option<String> = conn
        .query_row(
            "SELECT value_json FROM app_settings WHERE key = 'ai_settings'",
            [],
            |r| r.get(0),
        )
        .optional()
        .ok()
        .flatten();

    let mut hosts = Vec::new();
    let Some(raw) = json else {
        return hosts;
    };
    let Ok(settings) = serde_json::from_str::<AiSettings>(&raw) else {
        return hosts;
    };

    let mut candidate_urls = vec![
        settings.text_base_url,
        settings.vision_base_url,
        settings.external_parser_url,
    ];
    for profile in settings.saved_profiles {
        candidate_urls.push(profile.text_base_url);
        candidate_urls.push(profile.vision_base_url);
    }

    for url_str in candidate_urls {
        let trimmed = url_str.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Ok(u) = reqwest::Url::parse(trimmed) {
            if let Some(h) = u.host_str() {
                let normalized = normalize_host_str(h);
                if !normalized.is_empty() && !hosts.contains(&normalized) {
                    hosts.push(normalized);
                }
            }
        }
    }
    hosts
}

fn is_forbidden_header(name: &str) -> bool {
    let lower = name.trim().to_ascii_lowercase();
    lower == "host"
        || lower.starts_with("proxy-")
        || lower == "connection"
        || lower == "keep-alive"
        || lower == "transfer-encoding"
        || lower == "te"
        || lower == "trailer"
        || lower == "upgrade"
}

/// Proxies JSON HTTP requests (LLM chat completions, local Ollama / LM Studio, Docling)
/// through Rust `reqwest` so WebView2 `Origin: http://tauri.localhost` CORS restrictions
/// never block local or self-hosted AI servers.
#[tauri::command]
pub async fn proxy_http_json(
    db: tauri::State<'_, DbState>,
    req: ProxyHttpRequest,
) -> Result<ProxyHttpResponse, String> {
    let parsed = reqwest::Url::parse(&req.url).map_err(|e| format!("Invalid URL: {e}"))?;
    let scheme = parsed.scheme();
    if scheme != "http" && scheme != "https" {
        return Err(format!("Unsupported URL scheme: {scheme}"));
    }

    let raw_host = parsed
        .host_str()
        .ok_or_else(|| "URL missing host".to_string())?;
    let host_no_brackets = normalize_host_str(raw_host);
    if host_no_brackets.is_empty() {
        return Err("URL missing host".to_string());
    }
    let port = parsed
        .port_or_known_default()
        .ok_or_else(|| "URL missing port".to_string())?;

    let allowlisted_hosts = collect_allowlisted_hosts(&db);
    let allowlisted = allowlisted_hosts.iter().any(|h| h == &host_no_brackets);

    let resolved_addrs: Vec<SocketAddr> = if let Ok(ip) = host_no_brackets.parse::<IpAddr>() {
        if is_forbidden_ip(ip, allowlisted) {
            return Err(format!("Blocked request to forbidden IP address: {ip}"));
        }
        vec![SocketAddr::new(ip, port)]
    } else {
        let lookup_host = host_no_brackets.clone();
        let addrs = tauri::async_runtime::spawn_blocking(move || {
            (lookup_host.as_str(), port)
                .to_socket_addrs()
                .map(|iter| iter.collect::<Vec<SocketAddr>>())
        })
        .await
        .map_err(|e| format!("DNS lookup task failed: {e}"))?
        .map_err(|e| format!("DNS resolution failed for {host_no_brackets}: {e}"))?;

        if addrs.is_empty() {
            return Err(format!(
                "DNS resolution returned no addresses for {host_no_brackets}"
            ));
        }
        for addr in &addrs {
            if is_forbidden_ip(addr.ip(), allowlisted) {
                return Err(format!(
                    "Blocked request to forbidden resolved IP {} for host {}",
                    addr.ip(),
                    host_no_brackets
                ));
            }
        }
        addrs
    };

    let mut client_builder = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(120));
    if host_no_brackets.parse::<IpAddr>().is_err() {
        client_builder = client_builder.resolve_to_addrs(&host_no_brackets, &resolved_addrs);
    }
    let client = client_builder
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    let method = req
        .method
        .as_deref()
        .unwrap_or("POST")
        .to_uppercase();
    let mut builder = match method.as_str() {
        "GET" => client.get(parsed),
        "PUT" => client.put(parsed),
        _ => client.post(parsed),
    };

    if let Some(hdrs) = req.headers {
        for (k, v) in hdrs {
            if is_forbidden_header(&k) {
                continue;
            }
            builder = builder.header(&k, &v);
        }
    }
    if let Some(body) = req.body {
        builder = builder.body(body);
    }

    let resp = builder
        .send()
        .await
        .map_err(|e| format!("HTTP request failed: {e}"))?;
    let status = resp.status().as_u16();
    let ok = resp.status().is_success();
    let body = resp
        .text()
        .await
        .map_err(|e| format!("Failed reading response body: {e}"))?;

    Ok(ProxyHttpResponse { status, ok, body })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::{Ipv4Addr, Ipv6Addr};

    #[test]
    fn allows_public_ips_without_allowlist() {
        assert!(!is_forbidden_ip(IpAddr::V4(Ipv4Addr::new(8, 8, 8, 8)), false));
        assert!(!is_forbidden_ip(IpAddr::V4(Ipv4Addr::new(1, 1, 1, 1)), false));
        assert!(!is_forbidden_ip(
            IpAddr::V6("2606:4700:4700::1111".parse::<Ipv6Addr>().unwrap()),
            false
        ));
    }

    #[test]
    fn always_blocks_link_local_unspecified_and_multicast_even_when_allowlisted() {
        let always_blocked = [
            "169.254.169.254",
            "0.0.0.0",
            "::",
            "fe80::1",
            "224.0.0.1",
            "ff02::1",
            "::ffff:169.254.169.254",
            "::ffff:0.0.0.0",
        ];
        for s in always_blocked {
            let ip: IpAddr = s.parse().unwrap();
            assert!(is_forbidden_ip(ip, false), "{s} should be blocked when !allowlisted");
            assert!(is_forbidden_ip(ip, true), "{s} should ALWAYS be blocked even when allowlisted");
        }
    }

    #[test]
    fn blocks_loopback_private_and_cgnat_unless_allowlisted() {
        let conditional = [
            "127.0.0.1",
            "::1",
            "10.0.0.1",
            "172.16.0.1",
            "192.168.1.1",
            "100.64.0.1",
            "fc00::1",
            "fd00::1",
            "::ffff:127.0.0.1",
            "::ffff:192.168.1.1",
        ];
        for s in conditional {
            let ip: IpAddr = s.parse().unwrap();
            assert!(is_forbidden_ip(ip, false), "{s} should be blocked when !allowlisted");
            assert!(!is_forbidden_ip(ip, true), "{s} should be allowed when allowlisted");
        }
    }
}
