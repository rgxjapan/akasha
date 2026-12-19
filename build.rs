fn main() {
    #[cfg(target_os = "windows")]
    {
        let mut res = winres::WindowsResource::new();
        res.set_icon("resources/icon.ico");
        res.set("ProductName", "Tankō");
        res.set("FileDescription", "Tankō — Native Windows Manga & Comic Reader");
        res.set("CompanyName", "rgxjapan (kawaiisenpai)");
        res.set("LegalCopyright", "Copyright © 2026 rgxjapan (kawaiisenpai)");
        res.set("ProductVersion", "2.0.0.0");
        res.set("FileVersion", "2.0.0.0");
        if let Err(e) = res.compile() {
            eprintln!("winres warning: {e}");
        }
    }
}
