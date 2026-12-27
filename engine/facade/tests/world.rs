#[test]
fn demo_world() {
    let Ok(text) = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../target/world.json")) else { return };
    let out = facade::dispatch(&text);
    println!("{}", &out[..out.len().min(600)]);
}
