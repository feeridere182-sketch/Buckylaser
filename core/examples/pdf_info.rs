//! Mostra o que o importador tira de um PDF ou AI: `cargo run -p laser_core --example pdf_info -- arquivo.pdf`
fn main() {
    let path = std::env::args().nth(1).expect("diga o arquivo");
    let t = std::time::Instant::now();
    match laser_core::pdf_import::import_pdf(&std::fs::read(&path).expect("não deu para ler")) {
        Err(e) => println!("recusado: {e}"),
        Ok(r) => {
            println!("{:.1} x {:.1} mm, {} formas, {:?}, avisos: {:?}", r.width_mm, r.height_mm, r.shapes.len(), t.elapsed(), r.warnings);
            for s in r.shapes.iter().take(12) {
                let b = s.polylines.iter().filter_map(|p| p.bounds()).reduce(|a, b| a.union(b)).unwrap();
                println!("  cor {:?}, {} contornos, x {:.2}..{:.2}, y {:.2}..{:.2}", s.color, s.polylines.len(), b.min.x, b.max.x, b.min.y, b.max.y);
            }
        }
    }
}
