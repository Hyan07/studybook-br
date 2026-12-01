import { Plugin, ItemView, Modal, FuzzySuggestModal, Notice, TFile, TFolder, normalizePath, MarkdownView } from "obsidian";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import workerSource from "studybook-worker";
import { PageGallery, searchText } from "./navigation.mjs";
import { registerMarkdownInk } from "./markdown-ink.mjs";
import { recognizeCanvas, inkCanvas } from "./ocr.mjs";
import { PDFDocument, buf, sameBytes, addInk, eraseInk, findInk, moveInk, addPaper, appendPDF, reorderPage, addTextNote, pressureWidth, listInk } from "./pdf.mjs";

const VIEW="studybook-br-editor";
const HISTORY_MAX=64*1024*1024;
const say=(text)=>new Notice(text,5000);
const message=e=>e instanceof Error?e.message:String(e);
function cleanPath(raw){
  const s=raw.trim().replace(/\\/g,"/");
  if(!s||s.startsWith("/")||s.split("/").some(x=>!x||x==="."||x===".."||/[<>:"|?*\x00-\x1f]/.test(x)))throw Error("Nome ou caminho inválido.");
  return normalizePath(s.toLowerCase().endsWith(".pdf")?s:s+".pdf");
}
function parent(path){return path.includes("/")?path.slice(0,path.lastIndexOf("/")):"";}
async function ensureFolder(vault,path){
  if(!path)return;
  let current="";
  for(const s of path.split("/")){
    current=current?current+"/"+s:s;
    const existing=vault.getAbstractFileByPath(current);
    if(existing&&!(existing instanceof TFolder))throw Error("Já existe um arquivo em "+current);
    if(!existing)await vault.createFolder(current);
  }
}
function freePath(vault,path){
  let i=2,candidate=path;
  while(vault.getAbstractFileByPath(candidate))candidate=path.replace(/\.pdf$/i,"-"+i+++".pdf");
  return candidate;
}
function ask(app,title,initial="",multiline=false){
  return new Promise(resolve=>{
    class InputModal extends Modal{
      onOpen(){
        this.contentEl.createEl("h2",{text:title});
        const input=this.contentEl.createEl(multiline?"textarea":"input",{cls:"sb-input"});
        input.value=initial;
        input.placeholder=multiline?"Digite sua anotação":"Nome ou caminho no cofre";
        if(multiline)input.rows=5;
        const buttons=this.contentEl.createDiv({cls:"sb-modal-buttons"});
        const ok=buttons.createEl("button",{text:"Confirmar",cls:"mod-cta"});
        const submit=()=>{const val=input.value.trim();if(val){this.result=val;this.close();}};
        ok.addEventListener("click",submit);
        buttons.createEl("button",{text:"Cancelar"}).addEventListener("click",()=>this.close());
        input.addEventListener("keydown",e=>{if(e.key==="Enter"&&(!multiline||e.ctrlKey)){e.preventDefault();submit();}});
        setTimeout(()=>input.focus(),50);
      }
      onClose(){this.contentEl.empty();resolve(this.result??null);}
    }
    new InputModal(app).open();
  });
}
function confirmAction(app,title,detail){
  return new Promise(resolve=>{
    class ConfirmModal extends Modal{
      onOpen(){this.contentEl.createEl("h2",{text:title});this.contentEl.createEl("p",{text:detail});
        const row=this.contentEl.createDiv({cls:"sb-modal-buttons"});
        row.createEl("button",{text:"Cancelar"}).addEventListener("click",()=>this.close());
        row.createEl("button",{text:"Confirmar",cls:"mod-warning"}).addEventListener("click",()=>{this.ok=true;this.close();});}
      onClose(){this.contentEl.empty();resolve(!!this.ok);}
    }
    new ConfirmModal(app).open();
  });
}
function pickPDF(app,excluded=""){
  return new Promise(resolve=>{
    class Picker extends FuzzySuggestModal{
      getItems(){return this.app.vault.getFiles().filter(f=>f.extension.toLowerCase()==="pdf"&&f.path!==excluded);}
      getItemText(f){return f.path;}
      onChooseItem(f){this.chosen=f;resolve(f);}
      onClose(){super.onClose();setTimeout(()=>{if(!this.chosen)resolve(null);},0);}
    }
    const modal=new Picker(app);
    modal.setPlaceholder("Pesquisar PDF no cofre…");
    modal.open();
  });
}
function pickMany(app,excluded=""){
  return new Promise(resolve=>{
    class Multi extends Modal{
      onOpen(){
        this.selected=new Set();
        this.contentEl.createEl("h2",{text:"Acrescentar PDFs do cofre"});
        this.contentEl.createEl("p",{text:"Marque os PDFs na ordem em que deseja acrescentá-los. Os originais não serão alterados."});
        const search=this.contentEl.createEl("input",{cls:"sb-input",attr:{placeholder:"Filtrar pelo nome"}});
        const list=this.contentEl.createDiv({cls:"sb-pdf-list"});
        const files=this.app.vault.getFiles().filter(f=>f.extension.toLowerCase()==="pdf"&&f.path!==excluded).sort((a,b)=>a.path.localeCompare(b.path));
        const order=this.contentEl.createEl("p",{cls:"sb-order"});
        const render=()=>{
          list.empty();
          for(const f of files.filter(f=>f.path.toLowerCase().includes(search.value.toLowerCase()))){
            const label=list.createEl("label",{cls:"sb-pdf-option"}),cb=label.createEl("input",{attr:{type:"checkbox"}});
            cb.checked=this.selected.has(f);
            label.createSpan({text:f.path});
            cb.addEventListener("change",()=>{if(cb.checked)this.selected.add(f);else this.selected.delete(f);summary();});
          }
        };
        const summary=()=>{order.setText(Array.from(this.selected).map((f,i)=>(i+1)+". "+f.name).join(" • ")||"Nenhum PDF selecionado.");};
        search.addEventListener("input",render);render();summary();
        const actions=this.contentEl.createDiv({cls:"sb-modal-buttons"});
        actions.createEl("button",{text:"Acrescentar",cls:"mod-cta"}).addEventListener("click",()=>{if(this.selected.size){this.result=Array.from(this.selected);this.close();}});
        actions.createEl("button",{text:"Cancelar"}).addEventListener("click",()=>this.close());
      }
      onClose(){this.contentEl.empty();resolve(this.result??[]);}
    }
    new Multi(app).open();
  });
}
class StudyView extends ItemView{
  constructor(leaf,plugin){
    super(leaf);this.plugin=plugin;this.page=0;this.zoom=1;this.fit=true;
    this.tool="pen";this.color="#2255cc";this.width=2.5;this.markerWidth=14;this.finger=false;
    this.continuous=false;this.showThumbs=false;this.lastPen=0;this.pending=[];this.active=null;this.undoStack=[];this.redoStack=[];this.busy=false;this.closed=false;
  }
  getViewType(){return VIEW;}
  getDisplayText(){return this.file?.basename||"StudyBook BR";}
  getIcon(){return "book-open";}
  getState(){return {file:this.file?.path,page:this.page};}
  async setState(state,result){
    state=state||{};
    await super.setState(state,result);
    const f=this.app.vault.getAbstractFileByPath(state.file??"");
    if(f instanceof TFile&&f.extension.toLowerCase()==="pdf"){
      if(this.file?.path===f.path&&this.base)return;
      this.base=null;this.undoStack=[];this.redoStack=[];
      this.file=f;this.page=Math.max(0,Number(state.page)||0);
      if(this.root)await this.execute(()=>this.load());
    }
  }
  async onOpen(){
    this.closed=false;this.build();
    this.registerEvent(this.app.vault.on("modify",f=>{
      if(this.file===f&&!this.busy){this.status.setText("Arquivo alterado externamente. Recarregue antes de editar.");}
    }));
    this.registerEvent(this.app.vault.on("rename",f=>{if(this.file===f)this.titleEl.setText(f.basename);}));
    if(this.file)await this.execute(()=>this.load());
  }
  async onClose(){
    clearTimeout(this.timer);
    if(this.running)await this.running;
    if(this.pending.length&&this.file){
      try{await this.flush();}catch(e){say("StudyBook: não foi possível salvar ao fechar: "+message(e));console.error(e);}
    }
    this.closed=true;await this.disposeRender();this.contentEl.empty();
  }
  build(){
    this.contentEl.empty();
    this.root=this.contentEl.createDiv({cls:"sb-root"});
    const header=this.root.createDiv({cls:"sb-header"});
    this.titleEl=header.createEl("strong",{text:"StudyBook BR"});
    this.status=header.createSpan({cls:"sb-status",text:"Abra um PDF"});
    this.tools=this.root.createDiv({cls:"sb-toolbar"});
    this.buttons=[];
    const button=(row,label,fn,tip=label)=>{
      const b=row.createEl("button",{text:label,attr:{title:tip,"aria-label":tip}});
      b.addEventListener("click",()=>this.execute(fn));this.buttons.push(b);return b;
    };
    button(this.tools,"Abrir",async()=>{const f=await pickPDF(this.app,this.file?.path);if(f){await this.flush();await this.plugin.openPDF(f);}});
    button(this.tools,"＋ Aula",()=>this.importVault(),"Acrescentar PDFs do cofre");
    button(this.tools,"Importar",()=>this.importLocal(),"Importar PDFs do dispositivo");
    button(this.tools,"＋ Folha",()=>this.newPage(),"Inserir folha após a página");
    button(this.tools,"← Mover",()=>this.shift(-1),"Mover página para trás");
    button(this.tools,"Mover →",()=>this.shift(1),"Mover página para frente");
    button(this.tools,"Ir/mover",()=>this.goOrMove(),"Ir a uma página ou mover para qualquer posição");
    button(this.tools,"Excluir",()=>this.deletePage(),"Excluir página atual");
    button(this.tools,"Cópia PDF",()=>this.exportPDF(),"Salvar cópia PDF editável");
    button(this.tools,"Recarregar",async()=>{await this.flush();this.undoStack=[];this.redoStack=[];await this.load();});
    const ink=this.root.createDiv({cls:"sb-toolbar sb-ink-tools"});
    this.toolButtons={};
    for(const [key,label] of [["pen","Caneta"],["marker","Marca-texto"],["eraser","Borracha"],["move","Mover traço"],["line","Linha"],["rect","Retângulo"],["text","Texto"],["pan","Navegar"]]){
      const b=ink.createEl("button",{text:label,attr:{"aria-label":label}});
      b.addEventListener("click",()=>{if(this.active||this.busy)return;this.tool=key;this.updateTools();});
      this.toolButtons[key]=b;
    }
    const colors=ink.createEl("input",{attr:{type:"color",value:this.color,title:"Cor da tinta","aria-label":"Cor da tinta"}});
    colors.addEventListener("input",()=>{this.color=colors.value;});
    this.widthInput=ink.createEl("input",{attr:{type:"range",min:"0.5",max:"24",step:".5",value:String(this.width),title:"Espessura em pontos","aria-label":"Espessura"}});
    this.widthLabel=ink.createSpan({text:this.width+" pt"});
    this.widthInput.addEventListener("input",()=>{if(this.tool==="marker")this.markerWidth=Number(this.widthInput.value);else this.width=Number(this.widthInput.value);this.widthLabel.setText(this.widthInput.value+" pt");});
    const touch=ink.createEl("label",{cls:"sb-toggle"});
    const cb=touch.createEl("input",{attr:{type:"checkbox"}});touch.createSpan({text:"Desenhar com dedo"});
    cb.addEventListener("change",()=>{this.finger=cb.checked;this.updateTools();});
    button(ink,"Desfazer",()=>this.undo());
    button(ink,"Refazer",()=>this.redo());
    const nav=this.root.createDiv({cls:"sb-toolbar sb-navigation"});
    button(nav,"◀",()=>this.navigate(this.page-1),"Página anterior");
    this.pageLabel=nav.createSpan({text:"—"});
    button(nav,"▶",()=>this.navigate(this.page+1),"Próxima página");
    button(nav,"−",()=>this.changeZoom(.8),"Reduzir zoom");
    button(nav,"Ajustar",async()=>{await this.flush();this.fit=true;this.zoom=1;await this.render();});
    button(nav,"＋",()=>this.changeZoom(1.25),"Aumentar zoom");
    this.zoomLabel=nav.createSpan();
    const extra=this.root.createDiv({cls:"sb-toolbar sb-navigation"});
    button(extra,"Miniaturas",()=>this.toggleThumbs());
    button(extra,"Rolagem contínua",()=>this.toggleContinuous());
    button(extra,"Pesquisar",()=>this.searchPDF());
    button(extra,"OCR página",()=>this.ocrPage(false));
    button(extra,"Converter escrita",()=>this.ocrPage(true));
    button(extra,"Tela cheia",()=>this.toggleFocus());
    this.body=this.root.createDiv({cls:"sb-body"});
    this.thumbs=this.body.createDiv({cls:"sb-thumbnails"});this.thumbs.hidden=true;
    this.scroll=this.body.createDiv({cls:"sb-scroll"});
    this.galleryHost=this.scroll.createDiv({cls:"sb-continuous"});this.galleryHost.hidden=true;
    this.gallery=new PageGallery(this.galleryHost,this.scroll,i=>this.execute(()=>this.navigate(i)),"continuous");
    this.thumbnailGallery=new PageGallery(this.thumbs,this.thumbs,i=>this.execute(()=>this.navigate(i)),"thumb");
    this.sheet=this.scroll.createDiv({cls:"sb-sheet"});
    this.canvas=this.sheet.createEl("canvas",{cls:"sb-page"});
    this.overlay=this.sheet.createEl("canvas",{cls:"sb-overlay"});
    this.overlay.addEventListener("pointerdown",e=>this.pointerDown(e));
    this.overlay.addEventListener("pointermove",e=>this.pointerMove(e));
    this.overlay.addEventListener("pointerup",e=>this.pointerEnd(e,false));
    this.overlay.addEventListener("pointercancel",e=>this.pointerEnd(e,true));
    this.overlay.addEventListener("lostpointercapture",e=>this.pointerEnd(e,true));
    this.overlay.addEventListener("contextmenu",e=>e.preventDefault());
    this.updateTools();
    this.registerDomEvent(this.root.ownerDocument,"keydown",e=>{if(e.key==="Escape"&&this.focusMode){e.preventDefault();this.toggleFocus();}});
    this.registerDomEvent(this.scroll,"touchstart",e=>{if(this.active?.pointerType==="pen"||Date.now()-this.lastPen<400)e.preventDefault();},{passive:false});
  }
  updateTools(){
    for(const [key,b] of Object.entries(this.toolButtons)){b.classList.toggle("sb-active",key===this.tool);b.setAttribute("aria-pressed",String(key===this.tool));}
    this.overlay.classList.toggle("sb-pan",this.tool==="pan");
    this.overlay.classList.toggle("sb-finger",this.finger&&this.tool!=="pan");
    const w=this.tool==="marker"?this.markerWidth:this.width;this.widthInput.value=String(w);this.widthLabel.setText(w+" pt");
  }
  async execute(fn){
    if(this.busy||this.closed)return;
    this.busy=true;clearTimeout(this.timer);
    this.root?.classList.add("sb-busy");
    this.running=(async()=>{
      try{await fn();if(this.pending.length&&!this.active)this.schedule();}
      catch(e){console.error("StudyBook BR",e);say("StudyBook: "+message(e));this.status?.setText("Erro: "+message(e));}
      finally{this.busy=false;this.root?.classList.remove("sb-busy");}
    })();
    await this.running;
  }
  async load(){
    if(!this.file)throw Error("Selecione um PDF.");
    this.pending=[];this.active=null;this.base=null;this.viewport=null;
    const base=new Uint8Array(await this.app.vault.readBinary(this.file));
    // Recusa documentos criptografados em vez de gravar uma cópia danificada.
    await PDFDocument.load(base,{updateMetadata:false});
    this.base=base;this.titleEl.setText(this.file.basename);
    await this.openRender();await this.render();this.status.setText("PDF carregado");
  }
  async disposeRender(){
    if(this.sheet&&this.scroll)this.scroll.append(this.sheet);
    this.gallery?.clear();this.thumbnailGallery?.clear();
    if(this.renderTask){try{this.renderTask.cancel();await this.renderTask.promise;}catch{}this.renderTask=null;}
    if(this.pdf){try{await this.pdf.destroy();}catch{}this.pdf=null;}
  }
  async openRender(){
    await this.disposeRender();
    const task=pdfjs.getDocument({data:this.base.slice(),isEvalSupported:false,useSystemFonts:true,enableXfa:false});
    try{this.pdf=await task.promise;}catch(e){await task.destroy();throw e;}
    this.page=Math.min(this.pdf.numPages-1,Math.max(0,this.page));
  }
  async render(){
    if(!this.pdf||this.closed)return;
    const p=await this.pdf.getPage(this.page+1);
    const initial=p.getViewport({scale:1});
    const available=Math.max(180,this.scroll.clientWidth-28);
    const scale=this.fit?available/initial.width:this.zoom;
    this.viewport=p.getViewport({scale:Math.max(.15,Math.min(scale,4))});
    const v=this.viewport;
    const dpr=Math.max(1,Math.min(globalThis.devicePixelRatio||1,2.5,Math.sqrt(12000000/(v.width*v.height))));
    for(const c of [this.canvas,this.overlay]){
      c.width=Math.ceil(v.width*dpr);c.height=Math.ceil(v.height*dpr);
      c.style.width=v.width+"px";c.style.height=v.height+"px";
    }
    this.sheet.style.width=v.width+"px";this.sheet.style.height=v.height+"px";
    this.dpr=dpr;
    const ctx=this.canvas.getContext("2d",{alpha:false});
    this.renderTask=p.render({canvasContext:ctx,viewport:v,transform:[dpr,0,0,dpr,0,0],annotationMode:pdfjs.AnnotationMode.ENABLE,background:"rgb(255,255,255)"});
    await this.renderTask.promise;this.renderTask=null;
    this.pageLabel.setText("Página "+(this.page+1)+" / "+this.pdf.numPages);
    this.zoomLabel.setText(Math.round(v.scale*100)+"%");
    this.redraw();
    this.updateGallery();
    this.app.workspace.requestSaveLayout?.();
  }
  point(e){
    const r=this.overlay.getBoundingClientRect(),v=this.viewport;
    const x=Math.max(0,Math.min(v.width,(e.clientX-r.left)*v.width/r.width));
    const y=Math.max(0,Math.min(v.height,(e.clientY-r.top)*v.height/r.height));
    const [px,py]=v.convertToPdfPoint(x,y);
    return {x:px,y:py,p:e.pointerType==="pen"&&e.pressure>0?e.pressure:.565};
  }
  pointerDown(e){
    if(!this.viewport||!this.base||this.busy||this.closed||this.active||this.tool==="pan"||e.pointerType==="touch"&&(!this.finger||Date.now()-this.lastPen<800))return;
    if(e.pointerType==="pen")this.lastPen=Date.now();
    if(e.pointerType==="mouse"&&e.button!==0)return;
    e.preventDefault();clearTimeout(this.timer);
    let tool=this.tool;
    if(e.pointerType==="pen"&&(e.button===5||(e.buttons&32)))tool="eraser";
    const p=this.point(e);
    this.active={id:e.pointerId,pointerType:e.pointerType,tool,points:[p],color:tool==="marker"&&this.color==="#2255cc"?"#f4d03f":this.color,width:tool==="marker"?this.markerWidth:this.width,highlight:tool==="marker"};
    this.overlay.setPointerCapture(e.pointerId);this.redraw();
  }
  pointerMove(e){
    if(!this.active||this.active.id!==e.pointerId)return;
    e.preventDefault();
    const samples=e.getCoalescedEvents?.()||[];
    for(const s of samples.length?samples:[e]){
      const p=this.point(s),last=this.active.points.at(-1);
      if(Math.hypot(p.x-last.x,p.y-last.y)>.08)this.active.points.push(p);
    }
    this.redraw();
  }
  strokeShape(s){
    const a=s.points[0],b=s.points.at(-1);
    if(s.tool==="line")return {...s,points:[a,b]};
    if(s.tool==="rect")return {...s,points:[a,{x:b.x,y:a.y,p:.565},b,{x:a.x,y:b.y,p:.565},a]};
    return s;
  }
  pointerEnd(e,cancel){
    const a=this.active;if(!a||a.id!==e.pointerId)return;
    if(a.pointerType==="pen")this.lastPen=Date.now();
    if(!cancel&&e.type==="pointerup")a.points.push(this.point(e));
    this.active=null;
    if(this.overlay.hasPointerCapture(e.pointerId))this.overlay.releasePointerCapture(e.pointerId);
    if(cancel){this.redraw();this.schedule();return;}
    if(["pen","marker","line","rect"].includes(a.tool)){
      this.pending.push(this.strokeShape(a));this.status.setText("Anotações pendentes…");this.redraw();this.schedule();return;
    }
    this.redraw();
    this.execute(async()=>{
      await this.flush();
      if(a.tool==="eraser"){
        await this.edit(async doc=>eraseInk(doc.getPage(this.page),a.points,Math.max(4,10/(this.viewport?.scale||1)))>0);
      }else if(a.tool==="move"){
        const start=a.points[0],end=a.points.at(-1);
        await this.edit(async doc=>{
          const p=doc.getPage(this.page),hit=findInk(p,[start],12/(this.viewport?.scale||1),true);
          return moveInk(doc,p,hit,end.x-start.x,end.y-start.y);
        });
      }else if(a.tool==="text"){
        const value=await ask(this.app,"Inserir anotação de texto","",true);
        if(value)await this.edit(async doc=>{await addTextNote(doc,doc.getPage(this.page),{...a.points[0],text:value,color:this.color,size:12});return true;});
      }
    });
  }
  redraw(){
    if(!this.viewport||!this.overlay)return;
    const c=this.overlay.getContext("2d"),v=this.viewport,d=this.dpr||1;
    c.setTransform(1,0,0,1,0,0);c.clearRect(0,0,this.overlay.width,this.overlay.height);c.setTransform(d,0,0,d,0,0);
    const draw=s=>{
      const pts=this.strokeShape(s).points.map(p=>{const [x,y]=v.convertToViewportPoint(p.x,p.y);return {x,y,p:p.p};});
      if(!pts.length)return;
      c.save();c.strokeStyle=s.color;c.fillStyle=s.color;c.lineCap="round";c.lineJoin="round";
      c.globalAlpha=s.highlight ? .28 : 1;
      if(pts.length===1){c.beginPath();c.arc(pts[0].x,pts[0].y,s.width*v.scale/2,0,2*Math.PI);c.fill();}
      else if(s.highlight){c.lineWidth=s.width*v.scale;c.beginPath();c.moveTo(pts[0].x,pts[0].y);for(const p of pts.slice(1))c.lineTo(p.x,p.y);c.stroke();}
      else for(let i=1;i<pts.length;i++){const a=pts[i-1],b=pts[i];c.lineWidth=pressureWidth(s.width,(a.p+b.p)/2)*v.scale;c.beginPath();c.moveTo(a.x,a.y);c.lineTo(b.x,b.y);c.stroke();}
      c.restore();
    };
    for(const s of this.pending)draw(s);
    if(this.active){
      if(["pen","marker","line","rect"].includes(this.active.tool))draw(this.active);
      else if(this.active.tool==="eraser"||this.active.tool==="move"){
        const p=this.active.points.at(-1),[x,y]=v.convertToViewportPoint(p.x,p.y);
        c.beginPath();c.arc(x,y,10,0,Math.PI*2);c.strokeStyle="#e34d4d";c.lineWidth=1.5;c.stroke();
      }
    }
  }
  schedule(){
    clearTimeout(this.timer);
    if(this.pending.length)this.timer=setTimeout(()=>{if(this.active){this.schedule();return;}this.execute(()=>this.flush());},700);
  }
  pushHistory(stack,bytes){
    if(bytes.length>HISTORY_MAX)return;
    stack.push(bytes);
    while(stack.length>8||stack.reduce((sum,b)=>sum+b.length,0)>HISTORY_MAX)stack.shift();
  }
  async flush(){
    clearTimeout(this.timer);
    if(!this.pending.length)return;
    const batch=this.pending.slice(),page=this.page;
    await this.edit(async doc=>{for(const s of batch)addInk(doc,doc.getPage(page),s);return true;},true);
  }
  async persist(next){
    const old=this.base;
    if(!old||!this.file)throw Error("Nenhum PDF aberto.");
    const f=this.file,vault=this.app.vault;
    // Serializa as gravações deste plugin no mesmo dispositivo.
    await this.plugin.withWriteLock(async()=>{
      const current=vault.getAbstractFileByPath(f.path);
      const data=current instanceof TFile?new Uint8Array(await vault.readBinary(current)):null;
      if(!data||!sameBytes(old,data)){
        const path=freePath(vault,f.path.replace(/\.pdf$/i,"-conflito-"+new Date().toISOString().replace(/[:.]/g,"-")+".pdf"));
        this.file=await vault.createBinary(path,buf(next));
        this.titleEl.setText(this.file.basename);
        say("Conflito com a sincronização: alterações locais preservadas em "+path+". O original não foi sobrescrito.");
      }else await vault.modifyBinary(current,buf(next));
      this.base=next;
    });
  }
  async edit(change,clearPending=false){
    if(!this.base)return;
    const old=this.base;
    const doc=await PDFDocument.load(old,{updateMetadata:false});
    const oldPage=this.page;
    try{
      const changed=await change(doc);
      if(changed===false){this.status.setText("Nenhuma alteração");return;}
      const next=await doc.save({updateFieldAppearances:false});
      await this.persist(next);
    }catch(e){this.page=oldPage;throw e;}
    if(clearPending){this.pending=[];this.redraw();}
    this.pushHistory(this.undoStack,old);this.redoStack=[];
    this.status.setText("Salvo no PDF • sincronização externa");
    try{await this.openRender();await this.render();}
    catch(e){this.status.setText("PDF salvo; falha de visualização. Use Recarregar.");console.error(e);say("Alterações salvas, mas a visualização falhou.");}
  }
  async undo(){
    if(this.pending.length){this.pending.pop();this.redraw();this.status.setText(this.pending.length?"Anotações pendentes":"Último traço pendente removido");this.schedule();return;}
    const previous=this.undoStack.at(-1);if(!previous){say("Nada para desfazer nesta sessão.");return;}
    const old=this.base;await this.persist(previous);this.undoStack.pop();this.pushHistory(this.redoStack,old);
    await this.openRender();await this.render();this.status.setText("Alteração desfeita");
  }
  async redo(){
    await this.flush();const next=this.redoStack.at(-1);if(!next){say("Nada para refazer.");return;}
    const old=this.base;await this.persist(next);this.redoStack.pop();this.pushHistory(this.undoStack,old);
    await this.openRender();await this.render();this.status.setText("Alteração refeita");
  }
  async navigate(index){
    if(!this.pdf)return;await this.flush();this.page=Math.max(0,Math.min(this.pdf.numPages-1,index));await this.render();if(this.continuous)this.sheet.scrollIntoView({block:"start"});else this.scroll.scrollTop=0;this.thumbnailGallery?.reveal(this.page);
  }
  async changeZoom(factor){
    if(!this.viewport)return;await this.flush();this.zoom=Math.max(.15,Math.min(4,this.viewport.scale*factor));this.fit=false;await this.render();if(this.continuous)this.sheet.scrollIntoView({block:"start"});
  }
  updateGallery(){
    if(!this.pdf||!this.gallery)return;
    const width=Math.max(180,this.scroll.clientWidth-28);
    if(this.continuous){
      this.galleryHost.hidden=false;
      if(this.gallery.pdf!==this.pdf||this.gallery.width!==width||this.gallery.zoom!==this.zoom||this.gallery.fit!==this.fit){
        this.scroll.append(this.sheet);
        this.gallery.build(this.pdf,this.page,width,this.zoom,this.fit);
      }
      // Only one full-resolution editable canvas. Other pages render lazily.
      for(const e of this.gallery.entries)e.button.hidden=e.index===this.page;
      this.gallery.setActive(this.page);
      this.gallery.entries[this.page]?.button.after(this.sheet);
    }else{
      this.scroll.append(this.sheet);this.galleryHost.hidden=true;
      if(this.gallery.pdf)this.gallery.clear();
    }
    this.thumbs.hidden=!this.showThumbs;
    if(this.showThumbs){
      if(this.thumbnailGallery.pdf!==this.pdf)this.thumbnailGallery.build(this.pdf,this.page,112,1,true);
      this.thumbnailGallery.setActive(this.page);
    }else if(this.thumbnailGallery.pdf)this.thumbnailGallery.clear();
  }
  async toggleThumbs(){
    if(!this.pdf)return;await this.flush();this.showThumbs=!this.showThumbs;await this.render();
    if(this.continuous)this.sheet.scrollIntoView({block:"start"});
  }
  async toggleContinuous(){
    if(!this.pdf)return;await this.flush();this.continuous=!this.continuous;await this.render();
    if(this.continuous)this.sheet.scrollIntoView({block:"start"});else this.scroll.scrollTop=0;
  }
  async toggleFocus(){
    this.focusMode=!this.focusMode;this.root.classList.toggle("sb-focus",this.focusMode);
    if(this.pdf&&!this.active){await this.flush();await this.render();if(this.continuous)this.sheet.scrollIntoView({block:"start"});}
  }
  async searchPDF(){
    if(!this.pdf)return;
    await this.flush();
    const query=await ask(this.app,"Pesquisar texto no PDF","");
    if(!query)return;
    const matches=[];
    for(let i=0;i<this.pdf.numPages;i++){
      this.status.setText("Pesquisando "+(i+1)+"/"+this.pdf.numPages);
      const p=await this.pdf.getPage(i+1),content=await p.getTextContent();
      const snippet=searchText(content.items.map(t=>t.str||"").join(" "),query);
      if(snippet!==null)matches.push({i,snippet});
    }
    this.status.setText(matches.length+" página(s) encontrada(s)");
    const index=await new Promise(resolve=>{
      class Results extends Modal{
        onOpen(){
          this.contentEl.createEl("h2",{text:"Resultados: "+query});
          this.contentEl.createEl("p",{text:matches.length?matches.length+" página(s) com ocorrência.":"Nenhuma ocorrência no texto pesquisável. PDFs digitalizados podem precisar de OCR."});
          const list=this.contentEl.createDiv({cls:"sb-pdf-list"});
          for(const m of matches){
            const b=list.createEl("button",{cls:"sb-result",text:"Página "+(m.i+1)+" — "+m.snippet});
            b.addEventListener("click",()=>{this.result=m.i;this.close();});
          }
          this.contentEl.createEl("button",{text:"Fechar"}).addEventListener("click",()=>this.close());
        }
        onClose(){this.contentEl.empty();resolve(this.result??null);}
      }new Results(this.app).open();
    });
    if(index!==null)await this.navigate(index);
  }
  async ocrPage(onlyInk){
    if(!this.pdf)return;await this.flush();
    this.status.setText("Preparando OCR local…");
    let canvas;
    if(onlyInk){
      const doc=await PDFDocument.load(this.base,{updateMetadata:false});
      const p=await this.pdf.getPage(this.page+1),v=p.getViewport({scale:1.8});
      const strokes=listInk(doc.getPage(this.page)).filter(s=>!s.highlight).flatMap(s=>s.strokes.map(points=>({
        ...s,width:s.width*v.scale,points:points.map(pt=>{const [x,y]=v.convertToViewportPoint(pt.x,pt.y);return {x,y};})
      })));
      if(!strokes.length){this.status.setText("Nenhum traço de escrita nesta página.");return;}
      canvas=inkCanvas(strokes,v.width,v.height);
    }else{
      const p=await this.pdf.getPage(this.page+1),initial=p.getViewport({scale:1});
      const v=p.getViewport({scale:Math.min(2.5,1800/initial.width,2400/initial.height)});
      canvas=document.createElement("canvas");canvas.width=Math.ceil(v.width);canvas.height=Math.ceil(v.height);
      await p.render({canvasContext:canvas.getContext("2d",{alpha:false}),viewport:v,background:"white"}).promise;
    }
    const result=await recognizeCanvas(this.app,canvas,n=>this.status.setText("OCR local "+n+"%"));
    const text=await ask(this.app,onlyInk?"Revisar transcrição manuscrita (experimental)":"Revisar texto reconhecido",result,true);
    if(text){
      if(onlyInk){
        if(await confirmAction(this.app,"Inserir transcrição no PDF?","O texto será inserido como anotação editável no topo da página, sem apagar a tinta original. Cancele para copiar o texto.")){
          await this.edit(async doc=>{const page=doc.getPage(this.page);await addTextNote(doc,page,{x:25,y:page.getHeight()-25,text,color:"#111111",size:12});return true;});
        }else{await navigator.clipboard.writeText(text);say("Transcrição copiada.");}
      }else{await navigator.clipboard.writeText(text);say("Texto reconhecido copiado.");}
    }
    this.status.setText("OCR concluído; revise a transcrição.");
  }
  async importVault(){
    if(!this.base)return;await this.flush();
    const files=await pickMany(this.app,this.file.path);
    if(!files.length)return;
    const start=this.pdf.numPages;
    await this.edit(async doc=>{for(const f of files){const source=await PDFDocument.load(await this.app.vault.readBinary(f),{updateMetadata:false});await appendPDF(doc,source);}this.page=start;return true;});
  }
  async importLocal(){
    if(!this.base)return;await this.flush();
    const input=document.createElement("input");input.type="file";input.accept=".pdf,application/pdf";input.multiple=true;
    const selected=await new Promise(resolve=>{
      input.addEventListener("change",()=>resolve(Array.from(input.files||[])),{once:true});
      input.addEventListener("cancel",()=>resolve([]),{once:true});
      input.click();
    });
    if(!selected.length)return;
    const start=this.pdf.numPages;
    await this.edit(async doc=>{for(const f of selected){const source=await PDFDocument.load(await f.arrayBuffer(),{updateMetadata:false});await appendPDF(doc,source);}this.page=start;return true;});
  }
  async newPage(){
    if(!this.base)return;await this.flush();
    const kind=await new Promise(resolve=>{
      class PaperModal extends Modal{
        onOpen(){this.contentEl.createEl("h2",{text:"Escolher tipo de folha"});for(const [k,label] of [["branco","Em branco"],["pautado","Pautada"],["quadriculado","Quadriculada"],["pontilhado","Pontilhada"]]){
          this.contentEl.createEl("button",{text:label,cls:"sb-paper-option"}).addEventListener("click",()=>{this.value=k;this.close();});}}
        onClose(){this.contentEl.empty();resolve(this.value??null);}
      }new PaperModal(this.app).open();
    });
    if(!kind)return;
    await this.edit(async doc=>{addPaper(doc,this.page+1,kind);this.page++;return true;});
  }
  async shift(delta){
    if(!this.base)return;await this.flush();
    const target=this.page+delta;if(target<0||target>=this.pdf.numPages)return;
    await this.edit(async doc=>{reorderPage(doc,this.page,target);this.page=target;return true;});
  }
  async goOrMove(){
    if(!this.pdf)return;await this.flush();
    const total=this.pdf.numPages;
    const result=await new Promise(resolve=>{
      class MoveModal extends Modal{
        onOpen(){
          this.contentEl.createEl("h2",{text:"Navegar ou reorganizar"});
          const n=this.contentEl.createEl("input",{cls:"sb-input",attr:{type:"number",min:"1",max:String(total),value:"1"}});
          for(const [key,label] of [["go","Ir para página"],["move","Mover página atual"]]){
            this.contentEl.createEl("button",{text:label,cls:"sb-paper-option"}).addEventListener("click",()=>{const i=Number(n.value)-1;if(Number.isInteger(i)&&i>=0&&i<total){this.value={key,i};this.close();}else say("Página inválida.");});
          }}
        onClose(){this.contentEl.empty();resolve(this.value??null);}
      }new MoveModal(this.app).open();
    });
    if(!result)return;
    if(result.key==="go"){await this.navigate(result.i);return;}
    if(result.i!==this.page)await this.edit(async doc=>{reorderPage(doc,this.page,result.i);this.page=result.i;return true;});
  }
  async deletePage(){
    if(!this.pdf)return;await this.flush();
    if(this.pdf.numPages<=1){say("O PDF precisa ter pelo menos uma página.");return;}
    if(!await confirmAction(this.app,"Excluir página "+(this.page+1)+"?","A página e suas anotações serão removidas. Você pode desfazer nesta sessão; mantenha uma cópia de segurança."))return;
    await this.edit(async doc=>{doc.removePage(this.page);this.page=Math.min(this.page,doc.getPageCount()-1);return true;});
  }
  async exportPDF(){
    if(!this.base)return;await this.flush();
    const raw=await ask(this.app,"Salvar cópia editável",this.file.path.replace(/\.pdf$/i,"-copia.pdf"));
    if(!raw)return;
    const path=freePath(this.app.vault,cleanPath(raw));await ensureFolder(this.app.vault,parent(path));
    await this.app.vault.createBinary(path,buf(this.base));say("Cópia criada: "+path);
  }
}
export default class StudyBook extends Plugin{
  async onload(){
    this.writeQueue=Promise.resolve();
    this.workerURL=URL.createObjectURL(new Blob([workerSource],{type:"text/javascript"}));
    pdfjs.GlobalWorkerOptions.workerSrc=this.workerURL;
    this.registerView(VIEW,leaf=>new StudyView(leaf,this));
    registerMarkdownInk(this);
    this.addRibbonIcon("book-open","StudyBook BR: abrir PDF",()=>this.choose());
    this.addCommand({id:"open-pdf",name:"Abrir PDF para escrever",callback:()=>this.choose()});
    this.addCommand({id:"open-active-pdf",name:"Editar PDF ativo",checkCallback:checking=>{
      const f=this.app.workspace.getActiveFile();if(f?.extension.toLowerCase()!=="pdf")return false;
      if(!checking)this.openPDF(f).catch(e=>say(message(e)));return true;
    }});
    this.addCommand({id:"new-notebook",name:"Criar caderno PDF",callback:()=>this.createNotebook().catch(e=>say(message(e)))});
    this.addCommand({id:"markdown-paper",name:"Adicionar folha manuscrita à nota Markdown",checkCallback:checking=>{
      const v=this.app.workspace.getActiveViewOfType(MarkdownView);
      if(!v?.file)return false;
      if(!checking)this.markdownPaper(v).catch(e=>say(message(e)));return true;
    }});
    this.registerEvent(this.app.workspace.on("file-menu",(menu,file)=>{
      if(file instanceof TFile&&file.extension.toLowerCase()==="pdf")menu.addItem(item=>item.setTitle("Escrever com StudyBook BR").setIcon("pen-tool").onClick(()=>this.openPDF(file).catch(e=>say(message(e)))));
    }));
  }
  withWriteLock(fn){const next=this.writeQueue.then(fn);this.writeQueue=next.catch(()=>{});return next;}
  async choose(){try{const f=await pickPDF(this.app);if(f)await this.openPDF(f);}catch(e){say(message(e));}}
  async openPDF(file,existing){
    // Sempre reutiliza o editor já aberto para evitar duas sessões locais do mesmo PDF.
    const other=this.app.workspace.getLeavesOfType(VIEW).find(l=>l.view.file?.path===file.path&&l!==existing);
    if(other){this.app.workspace.revealLeaf(other);return;}
    const leaf=existing||this.app.workspace.getLeaf("tab");
    await leaf.setViewState({type:VIEW,active:true,state:{file:file.path,page:0}});
    this.app.workspace.revealLeaf(leaf);
  }
  async createNotebook(){
    const raw=await ask(this.app,"Criar caderno PDF","Caderno de estudos.pdf");
    if(!raw)return;
    const path=freePath(this.app.vault,cleanPath(raw));await ensureFolder(this.app.vault,parent(path));
    const doc=await PDFDocument.create();addPaper(doc,0,"pautado");
    const file=await this.app.vault.createBinary(path,buf(await doc.save()));
    await this.openPDF(file);
  }
  async markdownPaper(view){
    const note=view.file;
    const target=freePath(this.app.vault,note.path.replace(/\.md$/i,"-manuscrito.pdf"));
    const doc=await PDFDocument.create();addPaper(doc,0,"pautado");
    const f=await this.app.vault.createBinary(target,buf(await doc.save()));
    const link=this.app.fileManager.generateMarkdownLink(f,note.path);
    if(view.file===note)view.editor.replaceSelection("\n!"+link+"\n");
    else await this.app.vault.append(note,"\n!"+link+"\n");
    await this.openPDF(f);
  }
  onunload(){
    this.app.workspace.detachLeavesOfType(VIEW);
    // Não revoga imediatamente: o encerramento das views pode concluir uma gravação.
    if(this.workerURL){const url=this.workerURL;setTimeout(()=>URL.revokeObjectURL(url),10000);}
  }
}
