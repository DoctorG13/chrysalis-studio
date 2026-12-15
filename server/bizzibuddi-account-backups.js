import { gzipSync, gunzipSync } from "node:zlib";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, readdirSync, writeFileSync, rmSync, statSync } from "node:fs";
import { basename, join, relative, resolve, sep } from "node:path";

const TABLES = ["bizzibuddi_people","bizzibuddi_jobs","bizzibuddi_calendar","bizzibuddi_invoices","bizzibuddi_payments","bizzibuddi_automation_events","bizzibuddi_production","bizzibuddi_measurements","bizzibuddi_production_task_templates","bizzibuddi_production_time_entries","bizzibuddi_expenses","bizzibuddi_custom_field_definitions","bizzibuddi_custom_field_values","bizzibuddi_job_payments","bizzibuddi_quotes","bizzibuddi_invoice_line_items","bizzibuddi_document_profile_history","bizzibuddi_job_photos"];
const WORKSPACE_FIELDS = ["name","business_type","terminology_json","business_phone","business_email","business_address","business_website","default_hourly_rate_cents","default_charge_out_hourly_rate_cents","tax_registered","tax_label","tax_rate_basis_points","tax_registration_number","payment_bank_account_name","payment_bank_bsb","payment_bank_account_number","payment_payid","payment_instructions","payment_methods_json","accent_color","appearance_mode"];
const safeUserId = (value) => { const id=String(value||""); if(!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error("Invalid account identifier."); return id; };
const validId = (value) => { const id=basename(String(value||"")); if(id!==value || !/^bizzibuddi-[a-zA-Z0-9T_.-]+-[a-f0-9-]+\.bbbackup\.gz$/.test(id)) throw new Error("Invalid backup file."); return id; };

function collectFiles(root) {
  if(!existsSync(root)) return [];
  const output=[];
  const visit=(dir)=>{ for(const entry of readdirSync(dir,{withFileTypes:true})){ const full=join(dir,entry.name); if(entry.isSymbolicLink()) throw new Error("Backup cannot include symbolic links."); if(entry.isDirectory()) visit(full); else if(entry.isFile()) output.push({path:relative(root,full).split(sep).join("/"),data:readFileSync(full).toString("base64")}); }};
  visit(root); return output;
}
function writeFiles(root, files) {
  rmSync(root,{recursive:true,force:true}); mkdirSync(root,{recursive:true});
  for(const file of files){
    const name=String(file.path||"");
    if(!name || name.includes("\\") || name.startsWith("/") || name.split("/").some(p=>!p||p==="."||p==="..")) throw new Error("Backup contains an invalid file path.");
    const dest=resolve(root,name); if(!dest.startsWith(resolve(root)+sep)) throw new Error("Backup file path is outside the account folder.");
    const bytes=Buffer.from(String(file.data||""),"base64"); if(bytes.toString("base64")!==String(file.data||"")) throw new Error("Backup contains an invalid file.");
    mkdirSync(resolve(dest,".."),{recursive:true}); writeFileSync(dest,bytes,{flag:"wx",mode:0o600});
  }
}
function loadPackage(dir,idValue) {
  const id=validId(idValue), path=join(dir,id); if(!existsSync(path)) throw new Error("Backup could not be found.");
  const data=JSON.parse(gunzipSync(readFileSync(path),{maxOutputLength:512*1024*1024}).toString("utf8"));
  if(data?.format!=="bizzibuddi-account-backup" || data.version!==1 || !data.tables || !data.files) throw new Error("Unsupported or damaged backup file.");
  return data;
}
export function createAccountBackup(db,userId,dataDir,backupDir,name="",backupType="manual") {
  const id=safeUserId(userId); mkdirSync(backupDir,{recursive:true});
  const workspace=db.prepare("SELECT * FROM workspaces WHERE owner_user_id = ?").get(id);
  if(!workspace) throw new Error("Business workspace could not be found.");
  const tables=Object.fromEntries(TABLES.map(table=>[table,db.prepare(`SELECT * FROM "${table}" WHERE user_id = ?`).all(id)]));
  const logo=join(dataDir,"business-logos",id+".img"), photos=join(dataDir,"job-photos",id);
  const data={format:"bizzibuddi-account-backup",version:1,createdAt:new Date().toISOString(),name:String(name||"").trim().slice(0,80),backupType:["manual","scheduled","safety"].includes(backupType)?backupType:"manual",accountId:id,workspaceId:workspace.id,workspaceConfig:Object.fromEntries(WORKSPACE_FIELDS.map(f=>[f,workspace[f]])),tables,files:{logo:existsSync(logo)?readFileSync(logo).toString("base64"):null,jobPhotos:collectFiles(photos)}};
  const compressed=gzipSync(Buffer.from(JSON.stringify(data)),{level:6}), file=`bizzibuddi-${new Date().toISOString().replace(/[:.]/g,"-")}-${randomUUID()}.bbbackup.gz`;
  writeFileSync(join(backupDir,file),compressed,{flag:"wx",mode:0o600});
  return {id:file,name:data.name,createdAt:data.createdAt,backupType:data.backupType,size:compressed.length,checksum:createHash("sha256").update(compressed).digest("hex")};
}
export function listAccountBackups(dir,userId) {
  if(!existsSync(dir)) return []; const uid=safeUserId(userId);
  return readdirSync(dir,{withFileTypes:true}).filter(e=>e.isFile() && /^bizzibuddi-[a-zA-Z0-9T_.-]+-[a-f0-9-]+\.bbbackup\.gz$/.test(e.name)).flatMap(e=>{
    try{const p=join(dir,e.name),st=statSync(p),d=JSON.parse(gunzipSync(readFileSync(p),{maxOutputLength:512*1024*1024}).toString("utf8")); return d?.format==="bizzibuddi-account-backup"&&d.accountId===uid?[{id:e.name,name:String(d.name||""),createdAt:d.createdAt||st.mtime.toISOString(),backupType:d.backupType||"manual",size:st.size}]:[];}catch{return [];}
  }).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
}
export function renameAccountBackup(dir,idValue,userId,name) {
  const id=validId(idValue),d=loadPackage(dir,id); if(d.accountId!==safeUserId(userId)) throw new Error("Backup could not be found.");
  const cleaned=String(name||"").trim(); if(cleaned.length>80) throw new Error("Backup name must be 80 characters or fewer."); d.name=cleaned;
  const path=join(dir,id),tmp=path+".tmp"; writeFileSync(tmp,gzipSync(Buffer.from(JSON.stringify(d))),{flag:"wx",mode:0o600}); renameSync(tmp,path); return {id,name:cleaned};
}
export function deleteAccountBackup(dir,idValue,userId) {
  const id=validId(idValue),d=loadPackage(dir,id); if(d.accountId!==safeUserId(userId)) throw new Error("Backup could not be found."); rmSync(join(dir,id));
}
export function restoreAccountBackup(db,userId,backupDir,dataDir,backupId) {
  const uid=safeUserId(userId),d=loadPackage(backupDir,backupId);
  if(d.accountId!==uid) throw new Error("This backup belongs to a different account.");
  const workspace=db.prepare("SELECT id FROM workspaces WHERE owner_user_id = ?").get(uid);
  if(!workspace||workspace.id!==d.workspaceId) throw new Error("This backup does not match the current business workspace.");
  for(const table of TABLES){if(!Array.isArray(d.tables[table])) throw new Error(`Backup is missing required data: ${table}.`); for(const row of d.tables[table]) if(row.user_id!==uid) throw new Error("Backup contains records belonging to another account.");}
  if(!Array.isArray(d.files.jobPhotos)) throw new Error("Backup photo data is invalid.");
  const logo=d.files.logo, logoBytes=logo===null?null:Buffer.from(String(logo),"base64"); if(logo!==null&&logoBytes.toString("base64")!==logo) throw new Error("Backup logo data is invalid.");
  db.exec("PRAGMA foreign_keys = OFF; BEGIN IMMEDIATE;");
  try{
    for(const table of [...TABLES].reverse()) db.prepare(`DELETE FROM "${table}" WHERE user_id = ?`).run(uid);
    for(const table of TABLES){const rows=d.tables[table]; if(!rows.length) continue; const cols=db.prepare(`PRAGMA table_info("${table}")`).all().map(c=>c.name);
      for(const row of rows){const rowCols=Object.keys(row); if(rowCols.some(k=>!cols.includes(k))) throw new Error(`Backup schema mismatch in ${table}.`);
        const st=db.prepare(`INSERT INTO "${table}" (${rowCols.map(c=>`"${c}"`).join(",")}) VALUES (${rowCols.map(()=>"?").join(",")})`);
        st.run(...rowCols.map(c=>row[c]));}}
    const sets=WORKSPACE_FIELDS.map(f=>`"${f}" = ?`).join(", ");
    db.prepare(`UPDATE workspaces SET ${sets}, updated_at = ? WHERE id = ? AND owner_user_id = ?`).run(...WORKSPACE_FIELDS.map(f=>d.workspaceConfig[f]??null),new Date().toISOString(),workspace.id,uid);
    db.exec("COMMIT;");
  }catch(error){db.exec("ROLLBACK;");throw error;}finally{db.exec("PRAGMA foreign_keys = ON;");}
  writeFiles(join(dataDir,"job-photos",uid),d.files.jobPhotos);
  const logoDir=join(dataDir,"business-logos"),logoPath=join(logoDir,uid+".img"); mkdirSync(logoDir,{recursive:true}); if(logoBytes) writeFileSync(logoPath,logoBytes,{mode:0o600}); else rmSync(logoPath,{force:true});
  if(db.prepare("PRAGMA foreign_key_check").all().length) throw new Error("Restore completed but database relationship verification failed.");
  return {restored:true,tables:TABLES.length,photos:d.files.jobPhotos.length,logoRestored:Boolean(logoBytes)};
}
