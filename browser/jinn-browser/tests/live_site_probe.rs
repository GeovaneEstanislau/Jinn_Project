use std::process::Command;
use std::collections::HashMap;
use jbe_core::EngineError;
use jbe_net::{LoadedResource, ResourceLoader};
use jbe_url::Url;
use jinn_browser::BrowserSession;

struct LiveProbeLoader;

impl ResourceLoader for LiveProbeLoader {
    fn load(&self, url: &Url) -> Result<LoadedResource, EngineError> {
        let output = Command::new("curl.exe")
            .args(["-sL", "--max-time", "15", &url.as_str()])
            .output()
            .map_err(|e| EngineError::ResourceNotFound(format!("curl failed: {e}")))?;
        if !output.status.success() {
            return Err(EngineError::ResourceNotFound(format!(
                "curl exit {:?} for {}",
                output.status.code(),
                url.as_str()
            )));
        }
        let mime = if url.path.ends_with(".css") {
            "text/css"
        } else {
            "text/html"
        };
        Ok(LoadedResource {
            url: url.clone(),
            mime_type: mime.into(),
            bytes: output.stdout,
            headers: HashMap::new(),
        })
    }
}


#[test]
#[ignore = "Requires live internet access to jinn-os.dev.br"]
fn probe_jinn_os_dev_br_render_pipeline() {
    let mut session = BrowserSession::new(1280, 720, Box::new(LiveProbeLoader));
    let res = session.navigate("https://jinn-os.dev.br/");
    println!("navigate(https://jinn-os.dev.br/) => {:?}", res.as_ref().map(|_| "OK"));
    assert!(res.is_ok(), "Failed to load jinn-os.dev.br: {:?}", res.err());
    assert!(session.current_dom.is_some(), "DOM missing");
    assert!(session.current_layout.is_some(), "Layout missing");

    let ppm_path = std::path::Path::new("jinn_os_dev_br_render.ppm");
    let header = format!("P6\n{} {}\n255\n", session.backend.width, session.backend.height);
    let mut ppm_bytes = header.into_bytes();
    for &px in &session.backend.framebuffer {
        let r = ((px >> 16) & 0xFF) as u8;
        let g = ((px >> 8) & 0xFF) as u8;
        let b = (px & 0xFF) as u8;
        ppm_bytes.push(r);
        ppm_bytes.push(g);
        ppm_bytes.push(b);
    }
    std::fs::write(ppm_path, &ppm_bytes).expect("write PPM");
    println!("PPM saved to {} ({} bytes)", ppm_path.display(), ppm_bytes.len());
}

#[test]
#[ignore = "Requires live internet access to youtube.com"]
fn probe_youtube_com_render_pipeline() {
    let mut session = BrowserSession::new(1280, 720, Box::new(LiveProbeLoader));
    let res = session.navigate("https://www.youtube.com/");
    println!("navigate(https://www.youtube.com/) => {:?}", res.as_ref().map(|_| "OK"));
    assert!(res.is_ok(), "Failed to load youtube.com: {:?}", res.err());
    assert!(session.current_dom.is_some(), "DOM missing");
    assert!(session.current_layout.is_some(), "Layout missing");

    let ppm_path = std::path::Path::new("youtube_com_render.ppm");
    let header = format!("P6\n{} {}\n255\n", session.backend.width, session.backend.height);
    let mut ppm_bytes = header.into_bytes();
    for &px in &session.backend.framebuffer {
        let r = ((px >> 16) & 0xFF) as u8;
        let g = ((px >> 8) & 0xFF) as u8;
        let b = (px & 0xFF) as u8;
        ppm_bytes.push(r);
        ppm_bytes.push(g);
        ppm_bytes.push(b);
    }
    std::fs::write(ppm_path, &ppm_bytes).expect("write PPM");
    println!("PPM saved to {} ({} bytes)", ppm_path.display(), ppm_bytes.len());
}
