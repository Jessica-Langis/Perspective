//! One JSON-in, JSON-out entry point over the calculation engine.
//! The assembly of engine inputs is ported from the desktop app's storage layer
//! (hfi-storage: budget, cashflow, plan, guidance, scenario, wealth), with SQL
//! replaced by iteration over records.

mod assemble;
mod world;

use serde_json::{json, Value};

fn arg<T: serde::de::DeserializeOwned>(data: &Value, key: &str) -> Result<T, String> {
    serde_json::from_value(data.get(key).cloned().unwrap_or(Value::Null))
        .map_err(|e| format!("{key}: {e}"))
}

static LAST_PANIC: std::sync::Mutex<String> = std::sync::Mutex::new(String::new());

pub fn dispatch(request: &str) -> String {
    std::panic::set_hook(Box::new(|info| {
        if let Ok(mut last) = LAST_PANIC.lock() {
            *last = info.to_string();
        }
    }));
    let run = || -> Result<Value, String> {
        let req: Value = serde_json::from_str(request).map_err(|e| e.to_string())?;
        let data = &req["data"];
        match req["op"].as_str().unwrap_or("") {
            "analyze" => {
                let mut w: world::World = serde_json::from_value(data.clone()).map_err(|e| e.to_string())?;
                assemble::expect_pay(&mut w);
                assemble::analyze(&w)
            }
            "retirement" => {
                let w: world::World = serde_json::from_value(data.clone()).map_err(|e| e.to_string())?;
                assemble::retirement(&w)
            }
            "csvSample" => {
                let text: String = arg(data, "text")?;
                Ok(json!(hfi_ledger::import::sample(&text)?))
            }
            "csvParse" => {
                let text: String = arg(data, "text")?;
                let map: hfi_ledger::import::Mapping = arg(data, "mapping")?;
                let rows: Vec<Value> = hfi_ledger::import::parse(&text, &map)?
                    .into_iter()
                    .map(|r| match r.parsed {
                        Ok(p) => json!({"line": r.line, "raw": r.raw, "parsed": p}),
                        Err(e) => json!({"line": r.line, "raw": r.raw, "error": e}),
                    })
                    .collect();
                Ok(json!(rows))
            }
            "parseAmount" => {
                let text: String = arg(data, "text")?;
                Ok(json!(hfi_ledger::import::parse_amount(&text)?))
            }
            "validate" => {
                let kind: String = arg(data, "kind")?;
                world::validate(&kind, &data["record"]).map(|_| json!(true))
            }
            _ => Err("unknown operation".into()),
        }
    };
    match run() {
        Ok(v) => json!({ "ok": v }).to_string(),
        Err(e) => json!({ "error": e }).to_string(),
    }
}

/// Reserves a buffer the caller writes the request into.
#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    let mut buf = vec![0u8; len].into_boxed_slice();
    let ptr = buf.as_mut_ptr();
    std::mem::forget(buf);
    ptr
}

/// # Safety
/// `ptr`/`len` must be a buffer from `alloc` or a previous `call` result.
#[no_mangle]
pub unsafe extern "C" fn dealloc(ptr: *mut u8, len: usize) {
    drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len)));
}

/// Takes ownership of the request buffer; returns (pointer << 32 | length).
///
/// # Safety
/// `ptr`/`len` must be a filled buffer from `alloc`.
#[no_mangle]
pub unsafe extern "C" fn call(ptr: *mut u8, len: usize) -> u64 {
    let request = Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len));
    let out = dispatch(std::str::from_utf8(&request).unwrap_or("")).into_bytes().into_boxed_slice();
    let n = out.len() as u64;
    let p = Box::into_raw(out) as *mut u8 as usize as u64;
    (p << 32) | n
}

/// The message of the panic that stopped the last call, as (pointer << 32 | length).
#[no_mangle]
pub extern "C" fn last_panic() -> u64 {
    LAST_PANIC.lock().map_or(0, |m| ((m.as_ptr() as usize as u64) << 32) | m.len() as u64)
}
