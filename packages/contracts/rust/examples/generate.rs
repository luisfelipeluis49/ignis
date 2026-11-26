//! Generates src/generated.rs from ../schema. `cargo run --example generate` writes the file;
//! `-- --check` fails if it is stale.

use std::{error::Error, fs, path::Path, process::ExitCode};

use serde_json::{json, Map, Value};

const BANNER: &str = "\
// Generated from ../schema/*.schema.json by examples/generate.rs. Do not edit.
// Regenerate with: pnpm --filter @ignis/contracts run generate
";

/// Rewrites a schema, in memory only, into what typify reads. As in scripts/generate.js, every
/// `$ref` points at the single merged document.
fn localise(node: &mut Value) {
    match node {
        Value::Array(items) => items.iter_mut().for_each(localise),
        Value::Object(object) => {
            if let Some(Value::String(target)) = object.get_mut("$ref") {
                let name = target.rsplit('/').next().unwrap_or_default();
                *target = format!("#/definitions/{name}");
            }
            // Timestamps and ids stay strings, as in the TypeScript types: no date or uuid
            // library, and a value is written back exactly as it was read.
            if object
                .get("format")
                .is_some_and(|f| f == "date-time" || f == "uuid")
            {
                object.remove("format");
            }
            // The same for patterns: typify would check them with a regex crate.
            if object.get("pattern").is_some_and(Value::is_string) {
                object.remove("pattern");
            }
            // typify ignores `const`; a one-value enum means the same and is enforced.
            if object.get("const").is_some_and(Value::is_string) {
                let value = object.remove("const");
                object.insert("type".into(), "string".into());
                object.insert("enum".into(), Value::Array(value.into_iter().collect()));
            }
            object.values_mut().for_each(localise);
        }
        _ => {}
    }
}

fn generate(schema_dir: &Path) -> Result<String, Box<dyn Error>> {
    let mut files = Vec::new();
    for entry in fs::read_dir(schema_dir)? {
        let path = entry?.path();
        if path.to_string_lossy().ends_with(".schema.json") {
            files.push(path);
        }
    }
    files.sort();

    let mut definitions = Map::new();
    for file in files {
        let mut schema: Value = serde_json::from_str(&fs::read_to_string(&file)?)?;
        localise(&mut schema);
        let defs = schema["$defs"].as_object().ok_or("schema without $defs")?;
        for (name, def) in defs {
            if definitions.insert(name.clone(), def.clone()).is_some() {
                return Err(format!("duplicate definition name: {name}").into());
            }
        }
    }

    let root: schemars::schema::RootSchema =
        serde_json::from_value(json!({ "definitions": definitions }))?;
    let mut types = typify::TypeSpace::new(&typify::TypeSpaceSettings::default());
    types.add_root_schema(root)?;
    let file = syn::parse2::<syn::File>(types.to_stream()?)?;
    Ok(format!("{BANNER}\n{}", prettyplease::unparse(&file)))
}

fn main() -> Result<ExitCode, Box<dyn Error>> {
    let crate_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
    let output = crate_dir.join("src/generated.rs");
    let next = generate(&crate_dir.join("../schema"))?;
    if std::env::args().any(|arg| arg == "--check") {
        // A missing file is stale.
        if fs::read_to_string(&output).unwrap_or_default() != next {
            eprintln!("rust/src/generated.rs is stale. Run the generate script.");
            return Ok(ExitCode::FAILURE);
        }
    } else {
        fs::write(&output, next)?;
    }
    Ok(ExitCode::SUCCESS)
}
