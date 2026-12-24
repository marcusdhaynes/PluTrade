use std::{fs,path::{Path,PathBuf}};
fn walk(root:&Path,dir:&Path,items:&mut Vec<(String,PathBuf)>){
 for e in fs::read_dir(dir).unwrap(){let e=e.unwrap();let p=e.path();let ft=e.file_type().unwrap();assert!(!ft.is_symlink());if ft.is_dir(){walk(root,&p,items);continue}assert!(ft.is_file());
 let name=p.strip_prefix(root).unwrap().to_string_lossy().replace('\\',"/");
 if name.starts_with("api/")||matches!(name.as_str(),"sw.js"|"somniel-login.js"){continue}
 assert!(matches!(p.extension().and_then(|x|x.to_str()).unwrap_or(""),"html"|"js"|"mjs"|"css"|"json"|"svg"|"png"|"jpg"|"jpeg"|"ico"|"woff"|"woff2"|"webmanifest"|"webp"|"gif"),"{name}");
 assert!(p.metadata().unwrap().len()<=25*1024*1024);items.push((name,p));}
}
fn main(){let root=PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../dist").canonicalize().unwrap();let out=PathBuf::from(std::env::var_os("OUT_DIR").unwrap());let mut items=Vec::new();walk(&root,&root,&mut items);items.sort_by(|a,b|a.0.cmp(&b.0));assert!(items.len()<256&&items.iter().map(|x|x.1.metadata().unwrap().len()).sum::<u64>()<=128*1024*1024);
 let mut code=String::from("fn asset(p:&str)->Option<&'static [u8]>{match p{");for(name,src)in items{println!("cargo:rerun-if-changed={}",src.display());code+=&format!("{name:?}=>Some(include_bytes!({:?})),",src.to_str().unwrap());}code+="_=>None,}}";fs::write(out.join("embedded.rs"),code).unwrap();tauri_build::build();}
