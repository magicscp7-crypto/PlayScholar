use std::{
    io::{self, BufRead, BufReader, Read, Write},
    net::{SocketAddr, TcpStream},
    time::Duration,
};

// Only preset messages may leave this app, and only over the loopback interface.
// https://ukatech.shillest.net/ukadoc-spec/spec_sstp.html
#[derive(Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Notice {
    Test,
    Focus,
    Break,
    Finished,
    Level,
}

impl Notice {
    fn text(self, en: bool) -> &'static str {
        let (zh, english) = match self {
            Self::Test => ("伴学伙伴已就绪！", "Your study companion is ready!"),
            Self::Focus => ("开始专注，一起加油！", "Time to focus!"),
            Self::Break => ("休息一下，放松眼睛吧。", "Take a break and rest your eyes."),
            Self::Finished => ("这一轮结束啦！", "Session complete!"),
            Self::Level => ("伴学伙伴升级啦！", "Your companion leveled up!"),
        };
        if en {
            english
        } else {
            zh
        }
    }
}

fn send(addr: SocketAddr, message: Notice, en: bool) -> io::Result<()> {
    let timeout = Duration::from_millis(1200);
    let mut stream = TcpStream::connect_timeout(&addr, timeout)?;
    stream.set_write_timeout(Some(timeout))?;
    stream.set_read_timeout(Some(timeout))?;
    write!(
        stream,
        "SEND SSTP/1.0\r\nCharset: UTF-8\r\nSender: PlayScholar\r\nScript: \\0{}\\e\r\n\r\n",
        message.text(en)
    )?;
    let mut status = String::new();
    BufReader::new(stream.take(256)).read_line(&mut status)?;
    let mut fields = status.split_whitespace();
    if fields.next().is_some_and(|s| s.starts_with("SSTP/1.")) && fields.next() == Some("200") {
        return Ok(());
    }
    Err(io::Error::new(
        io::ErrorKind::InvalidData,
        "SSTP request rejected",
    ))
}

#[tauri::command]
pub async fn companion_notice(window: tauri::Window, message: Notice, en: bool) -> Result<(), ()> {
    if window.label() != "main" {
        return Err(());
    }
    tauri::async_runtime::spawn_blocking(move || send(([127, 0, 0, 1], 9801).into(), message, en))
        .await
        .map_err(|_| ())?
        .map_err(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn local_sstp_protocol() {
        for (code, en) in [(200, false), (400, true)] {
            let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            let address = listener.local_addr().unwrap();
            let server = std::thread::spawn(move || {
                let (mut client, _) = listener.accept().unwrap();
                client
                    .set_read_timeout(Some(Duration::from_secs(2)))
                    .unwrap();
                let mut buf = String::new();
                let mut reader = BufReader::new(&client);
                while !buf.ends_with("\r\n\r\n") {
                    assert!(reader.read_line(&mut buf).unwrap() > 0);
                }
                assert_eq!(buf,format!("SEND SSTP/1.0\r\nCharset: UTF-8\r\nSender: PlayScholar\r\nScript: \\0{}\\e\r\n\r\n",Notice::Test.text(en)));
                write!(client, "SSTP/1.4 {code} Response\r\n\r\n").unwrap();
            });
            assert_eq!(send(address, Notice::Test, en).is_ok(), code == 200);
            server.join().unwrap();
        }
    }
}
