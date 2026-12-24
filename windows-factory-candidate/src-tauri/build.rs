use std::{fs,path::{Path,PathBuf}};
fn add(root:&Path,p:&Path,out:&Path,items:&mut Vec<(String,PathBuf)>){
 assert!(p.is_file()&&!fs::symlink_metadata(p).unwrap().file_type().is_symlink(),"bad asset");
 let rel=p.strip_prefix(root).unwrap().to_str().unwrap().replace('\\',"/");
 assert!(!rel.contains(['\\',':','%','\0'])&&rel.len()<=512);
 let dest=out.join(&rel);fs::create_dir_all(dest.parent().unwrap()).unwrap();fs::copy(p,&dest).unwrap();
 println!("cargo:rerun-if-changed={}",p.display());items.push((rel,dest));
}
fn visit(root:&Path,dir:&Path,out:&Path,items:&mut Vec<(String,PathBuf)>){
 for e in fs::read_dir(dir).unwrap(){let e=e.unwrap();let p=e.path();let t=e.file_type().unwrap();assert!(!t.is_symlink());if t.is_dir(){visit(root,&p,out,items);continue}
  assert!(["css","js","mjs","json","svg","png","jpg","jpeg","webp","gif","ico","woff2","woff","wasm","txt"].contains(&p.extension().and_then(|x|x.to_str()).unwrap_or("")),"unexpected asset");
  add(root,&p,out,items);
 }
}
fn main(){
 let root=PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../dist").canonicalize().unwrap();
 let out=PathBuf::from(std::env::var_os("OUT_DIR").unwrap()).join("plutrade-embedded");
 let mut items=Vec::new();
 for n in ["index.html","manifest.webmanifest","logo.png","image.png","image-transparent.png","pwa-icon.svg","somniel-login.js","version.json"]{add(&root,&root.join(n),&out,&mut items);}
 visit(&root,&root.join("assets"),&out,&mut items);items.sort();
 // No worker, backend PHP, secret material, API bridge or update channel.
 let mut code=String::from("fn asset(p:&str)->Option<&'static [u8]>{match p{");
 for (name,path) in items {code+=&format!("{name:?}=>Some(include_bytes!({:?})),",path.to_str().unwrap());}
 code+="_=>None,}}";fs::write(out.parent().unwrap().join("embedded.rs"),code).unwrap();tauri_build::build();
}
