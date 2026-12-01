import { MarkdownRenderChild, MarkdownView, Modal, Notice, TFile } from "obsidian";
import { recognizeCanvas, inkCanvas } from "./ocr.mjs";
const notice=s=>new Notice(s,6000);
const newID=()=>globalThis.crypto?.randomUUID?.()||Date.now().toString(36)+Math.random().toString(36).slice(2);
export function freshInk(){return {v:1,id:newID(),height:360,strokes:[],text:""};}
export function parseInk(source){
  const data=JSON.parse(source);
  if(data.v!==1||typeof data.id!=="string"||!/^[a-zA-Z0-9-]{1,100}$/.test(data.id)||!Array.isArray(data.strokes))throw Error("Bloco manuscrito inválido.");
  if(data.strokes.length>20000)throw Error("Bloco muito grande.");
  return {...data,height:Math.max(120,Math.min(1200,Number(data.height)||360)),text:typeof data.text==="string"?data.text:""};
}
export function replaceInkBlock(note,id,expected,next){
  let count=0,conflict=false;
  const replaced=note.replace(/(^[ \t]*```studybook-ink[ \t]*\r?\n)([\s\S]*?)(^\s*```[ \t]*(?=\r?$))/gm,(all,open,body,close)=>{
    let found;try{found=JSON.parse(body.trim());}catch{return all;}
    if(found.id!==id)return all;
    count++;
    if(JSON.stringify(found)!==JSON.stringify(expected)){conflict=true;return all;}
    return open+JSON.stringify(next)+"\n"+close.trimStart();
  });
  if(count!==1||conflict)throw Error("O bloco foi alterado em outra sessão. A nota não foi sobrescrita.");
  return replaced;
}
function review(app,title,value){
  return new Promise(resolve=>{
    class Review extends Modal{
      onOpen(){this.contentEl.createEl("h2",{text:title});this.contentEl.createEl("p",{text:"Reconhecimento experimental: revise o texto. A tinta original não será apagada."});
        const t=this.contentEl.createEl("textarea",{cls:"sb-input",attr:{rows:"8"}});t.value=value;
        const row=this.contentEl.createDiv({cls:"sb-modal-buttons"});
        row.createEl("button",{text:"Salvar texto",cls:"mod-cta"}).addEventListener("click",()=>{this.result=t.value;this.close();});
        row.createEl("button",{text:"Cancelar"}).addEventListener("click",()=>this.close());
      }
      onClose(){this.contentEl.empty();resolve(this.result??null);}
    }new Review(app).open();
  });
}
export function registerMarkdownInk(plugin){
  plugin.addCommand({id:"insert-inline-ink",name:"Inserir bloco de escrita manual na nota",checkCallback:checking=>{
    const v=plugin.app.workspace.getActiveViewOfType(MarkdownView);if(!v?.file)return false;
    if(!checking)v.editor.replaceSelection("\n```studybook-ink\n"+JSON.stringify(freshInk())+"\n```\n");
    return true;
  }});
  plugin.registerMarkdownCodeBlockProcessor("studybook-ink",(source,el,ctx)=>{
    try{ctx.addChild(new InkBlock(el,plugin,ctx.sourcePath,parseInk(source)));}
    catch(e){el.createEl("p",{text:"StudyBook: "+e.message});}
  });
}
class InkBlock extends MarkdownRenderChild{
  constructor(el,plugin,path,data){super(el);this.plugin=plugin;this.path=path;this.data=data;this.base=structuredClone(data);this.color="#2255cc";this.width=2.5;this.tool="pen";this.finger=false;this.history=[];this.future=[];this.lastPen=0;this.queue=Promise.resolve();}
  onload(){
    const el=this.containerEl;el.empty();el.addClass("sb-inline-ink");
    const bar=el.createDiv({cls:"sb-toolbar"});
    const status=el.createDiv({cls:"sb-status",text:"Bloco manuscrito editável"});
    this.status=status;
    const button=(name,fn)=>bar.createEl("button",{text:name}).addEventListener("click",e=>{e.stopPropagation();e.preventDefault();Promise.resolve().then(fn).catch(e=>notice(e.message));});
    button("Caneta",()=>{this.tool="pen";status.setText("Caneta");});
    button("Marca-texto",()=>{this.tool="marker";status.setText("Marca-texto");});
    button("Borracha",()=>{this.tool="eraser";status.setText("Borracha");});
    const color=bar.createEl("input",{attr:{type:"color",value:this.color,"aria-label":"Cor"}});
    color.addEventListener("input",()=>this.color=color.value);
    const width=bar.createEl("input",{attr:{type:"range",min:"1",max:"12",step:".5",value:"2.5","aria-label":"Espessura"}});
    width.addEventListener("input",()=>this.width=Number(width.value));
    button("Dedo",()=>{this.finger=!this.finger;this.canvas.style.touchAction=this.finger?"none":"pan-y";status.setText(this.finger?"Dedo habilitado":"Somente caneta e mouse");});
    button("Desfazer",()=>this.step(this.history,this.future));
    button("Refazer",()=>this.step(this.future,this.history));
    button("Converter em texto",async()=>{
      if(!this.data.strokes.length){notice("Escreva algo primeiro.");return;}
      status.setText("Reconhecendo…");
      try{
        const image=inkCanvas(this.data.strokes,1000,this.data.height);
        const value=await recognizeCanvas(this.plugin.app,image,p=>status.setText("OCR "+p+"%"));
        const corrected=await review(this.plugin.app,"Revisar escrita reconhecida",value);
        if(corrected!==null){this.snapshot();this.data.text=corrected;this.refreshText();await this.save();}
      }finally{status.setText("Tinta original preservada");}
    });
    button("Editar texto",async()=>{const v=await review(this.plugin.app,"Editar transcrição",this.data.text);if(v!==null){this.snapshot();this.data.text=v;this.refreshText();await this.save();}});
    button("Copiar texto",async()=>{if(!this.data.text)return notice("Ainda não há transcrição.");await navigator.clipboard.writeText(this.data.text);notice("Texto copiado.");});
    const canvas=el.createEl("canvas",{cls:"sb-inline-canvas"});this.canvas=canvas;canvas.width=1000;canvas.height=this.data.height;canvas.style.aspectRatio="1000 / "+this.data.height;
    this.text=el.createEl("pre",{cls:"sb-transcript"});
    this.refreshText();this.draw();
    this.registerDomEvent(canvas,"pointerdown",e=>{
      if(this.active||e.pointerType==="touch"&&(!this.finger||Date.now()-this.lastPen<800)||e.pointerType==="mouse"&&e.button!==0)return;
      if(e.pointerType==="pen")this.lastPen=Date.now();
      e.preventDefault();e.stopPropagation();canvas.setPointerCapture(e.pointerId);
      const tool=e.pointerType==="pen"&&(e.button===5||e.buttons&32)?"eraser":this.tool;
      this.active={id:e.pointerId,tool,color:this.color,width:tool==="marker"?12:this.width,highlight:tool==="marker",points:[this.point(e)]};this.draw();
    });
    this.registerDomEvent(canvas,"pointermove",e=>{
      if(this.active?.id!==e.pointerId)return;e.preventDefault();
      const samples=e.getCoalescedEvents?.()||[];for(const s of samples.length?samples:[e])this.active.points.push(this.point(s));
      this.draw();
    });
    const end=(e,cancel)=>{
      if(this.active?.id!==e.pointerId)return;
      const s=this.active;this.active=null;
      if(e.pointerType==="pen")this.lastPen=Date.now();
      if(!cancel){
        s.points.push(this.point(e));this.snapshot();
        if(s.tool==="eraser"){
          const near=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)<15;
          this.data.strokes=this.data.strokes.filter(old=>!old.points.some(p=>s.points.some(q=>near(p,q))));
        }else this.data.strokes.push(s);
        this.save().catch(e=>notice(e.message));
      }
      this.draw();
    };
    this.registerDomEvent(canvas,"pointerup",e=>end(e,false));
    this.registerDomEvent(canvas,"pointercancel",e=>end(e,true));
    this.registerDomEvent(canvas,"lostpointercapture",e=>end(e,true));
    this.registerDomEvent(canvas,"contextmenu",e=>e.preventDefault());
  }
  point(e){const r=this.canvas.getBoundingClientRect();return {x:Math.max(0,Math.min(1000,(e.clientX-r.left)*1000/r.width)),y:Math.max(0,Math.min(this.data.height,(e.clientY-r.top)*this.data.height/r.height)),p:e.pointerType==="pen"&&e.pressure>0?e.pressure:.55};}
  snapshot(){this.history.push(structuredClone(this.data));if(this.history.length>20)this.history.shift();this.future=[];}
  async step(from,to){if(!from.length)return;to.push(structuredClone(this.data));this.data=from.pop();this.draw();this.refreshText();await this.save();}
  refreshText(){this.text.setText(this.data.text||"");this.text.hidden=!this.data.text;}
  draw(){
    const c=this.canvas.getContext("2d");c.clearRect(0,0,1000,this.data.height);c.lineCap="round";c.lineJoin="round";
    for(const s of [...this.data.strokes,...(this.active&&this.active.tool!=="eraser"?[this.active]:[])]){
      const pts=s.points||[];if(!pts.length)continue;c.strokeStyle=s.color;c.globalAlpha=s.highlight?.28:1;
      c.lineWidth=s.width||2;
      if(s.highlight){c.beginPath();c.moveTo(pts[0].x,pts[0].y);for(const p of pts.slice(1))c.lineTo(p.x,p.y);c.stroke();}
      else if(pts.length===1){c.beginPath();c.moveTo(pts[0].x,pts[0].y);c.lineTo(pts[0].x+.1,pts[0].y);c.stroke();}
      else for(let i=1;i<pts.length;i++){const a=pts[i-1],b=pts[i];c.lineWidth=(s.width||2)*(.35+1.15*((a.p+b.p)/2||.5));c.beginPath();c.moveTo(a.x,a.y);c.lineTo(b.x,b.y);c.stroke();}
    }c.globalAlpha=1;
  }
  save(){
    const next=structuredClone(this.data);
    const task=this.queue.then(async()=>{
      const f=this.plugin.app.vault.getAbstractFileByPath(this.path);if(!(f instanceof TFile))throw Error("Nota não encontrada.");
      await this.plugin.app.vault.process(f,old=>replaceInkBlock(old,next.id,this.base,next));this.base=next;this.status?.setText("Salvo na própria nota");
    });
    this.queue=task.catch(async e=>{
      this.status?.setText("Conflito: uma cópia de recuperação será criada.");
      // Preserve the attempted edit separately instead of overwriting a changed note.
      const path=this.path.replace(/\.md$/i,"")+"-tinta-recuperada-"+newID()+".md";
      try{await this.plugin.app.vault.create(path,"```studybook-ink\n"+JSON.stringify(next)+"\n```\n");notice("Tinta preservada em "+path);}
      catch(err){notice("Não foi possível gravar a recuperação: "+err.message);}
      console.error(e);
    });
    return task;
  }
}
