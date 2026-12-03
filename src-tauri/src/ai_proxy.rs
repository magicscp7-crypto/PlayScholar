use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::time::Duration;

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

/// Proxies JSON HTTP requests (LLM chat completions, local Ollama / LM Studio, Docling)
/// through Rust `reqwest` so WebView2 `Origin: http://tauri.localhost` CORS restrictions
/// never block local or self-hosted AI servers.
#[tauri::command]
pub async fn proxy_http_json(req: ProxyHttpRequest) -> Result<ProxyHttpResponse, String> {
    let parsed = reqwest::Url::parse(&req.url).map_err(|e| format!("Invalid URL: {e}"))?;
    let scheme = parsed.scheme();
    if scheme != "http" && scheme != "https" {
        return Err(format!("Unsupported URL scheme: {scheme}"));
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(120))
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
