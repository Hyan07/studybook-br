// PDF navigation uses small lazy-rendered canvases; the selected page keeps the full editor.
export const normalizeSearch = text => String(text).normalize("NFD").replace(/\p{M}/gu,"").toLocaleLowerCase("pt-BR").replace(/\s+/g," ").trim();
export function searchText(text,query){
  const q=normalizeSearch(query),t=normalizeSearch(text);
  if(!q)return null;
  const i=t.indexOf(q);if(i<0)return null;
  return (i>45?"…":"")+t.slice(Math.max(0,i-45),i+q.length+65)+(i+q.length+65<t.length?"…":"");
}
export class PageGallery {
  constructor(host,scroll,choose,mode="thumb"){
    this.host=host;this.scroll=scroll;this.choose=choose;this.mode=mode;this.generation=0;this.tasks=new Set();this.entries=[];this.visible=new Set();
  }
  clear(){
    this.generation++;this.observer?.disconnect();this.observer=null;
    for(const t of this.tasks)try{t.cancel();}catch{}
    this.tasks.clear();this.entries=[];this.visible.clear();
    this.host.replaceChildren();this.pdf=null;
  }
  build(pdf,active,width,zoom,fit){
    this.clear();this.pdf=pdf;this.width=width;this.zoom=zoom;this.fit=fit;
    const doc=this.host.ownerDocument;
    for(let i=0;i<pdf.numPages;i++){
      const button=doc.createElement("button");
      button.type="button";button.className="sb-gallery-page"+(i===active?" sb-current":"");
      button.dataset.index=String(i);button.setAttribute("aria-label","Editar página "+(i+1));
      const label=doc.createElement("span");label.textContent="Página "+(i+1)+(this.mode==="continuous"?" · Toque para editar":"");button.append(label);
      const canvas=doc.createElement("canvas");button.prepend(canvas);
      if(this.mode==="continuous"){canvas.style.width=Math.min(2400,width)+"px";canvas.style.height=Math.min(3200,width*1.414)+"px";}
      button.addEventListener("click",()=>this.choose(i));this.host.append(button);
      this.entries.push({button,canvas,index:i,rendered:false,running:false});
    }
    this.observer=new IntersectionObserver(changes=>{
      for(const c of changes){
        const index=Number(c.target.dataset.index);
        if(c.isIntersecting)this.visible.add(index);else this.visible.delete(index);
      }
      // Keep canvas memory bounded; distant pages become placeholders again.
      for(const entry of this.entries){
        if(entry.rendered&&!this.visible.has(entry.index)&&Math.abs(entry.index-this.active)>3){
          entry.canvas.width=1;entry.canvas.height=1;entry.rendered=false;
        }
      }
      this.pump();
    },{root:this.scroll,rootMargin:this.mode==="continuous"?"400px 0px":"150px 0px"});
    for(const e of this.entries)this.observer.observe(e.button);
    this.setActive(active);
  }
  setActive(index){this.active=index;for(const e of this.entries)e.button.classList.toggle("sb-current",e.index===index);}
  async pump(){
    if(this.pumping)return;
    this.pumping=true;const generation=this.generation;
    try{
      while(generation===this.generation){
        const e=this.entries.find(x=>this.visible.has(x.index)&&!x.rendered&&!x.running);
        if(!e)break;
        e.running=true;let task;
        try{
          const page=await this.pdf.getPage(e.index+1);
          if(generation!==this.generation)break;
          const original=page.getViewport({scale:1});
          const display=this.mode==="thumb"?112:Math.min(2400,this.fit?this.width:original.width*this.zoom);
          const v=page.getViewport({scale:Math.min(2,display/original.width)});
          e.canvas.width=Math.ceil(v.width);e.canvas.height=Math.ceil(v.height);
          e.canvas.style.width=display+"px";e.canvas.style.height=display*v.height/v.width+"px";
          task=page.render({canvasContext:e.canvas.getContext("2d",{alpha:false}),viewport:v,background:"white"});
          this.tasks.add(task);await task.promise;
          if(generation===this.generation)e.rendered=true;
        }catch(err){if(generation===this.generation){e.rendered=true;console.warn("StudyBook: miniatura",err);}}
        finally{if(task)this.tasks.delete(task);e.running=false;}
      }
    }finally{this.pumping=false;if(generation!==this.generation&&this.pdf)this.pump();}
  }
  reveal(index){this.entries[index]?.button.scrollIntoView({block:"nearest",inline:"nearest"});}
}
