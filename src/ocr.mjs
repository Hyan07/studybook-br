import { createWorker } from "tesseract.js";
// All executable OCR assets are installed locally; no documents are uploaded.
export async function recognizeCanvas(app,canvas,progress=()=>{}){
  const root=app.vault.configDir+"/plugins/studybook-br/ocr";
  if(!await app.vault.adapter.exists(root+"/worker.min.js")){
    // Native detector is a useful optional fallback, but not available in all WebViews.
    if(typeof globalThis.TextDetector==="function"){
      const rows=await new globalThis.TextDetector().detect(canvas);
      return rows.map(x=>x.rawValue).join("\n").trim();
    }
    throw Error("Instale o pacote completo ZIP da versão do StudyBook (pasta ocr). O BRAT sozinho não instala os modelos.");
  }
  const resource=path=>app.vault.adapter.getResourcePath(path).split("?")[0];
  const worker=await createWorker("por",1,{
    workerPath:resource(root+"/worker.min.js"),
    corePath:resource(root+"/core"),
    langPath:resource(root+"/lang"),
    workerBlobURL:true,cacheMethod:"none",
    logger:m=>{if(m.status==="recognizing text")progress(Math.round(m.progress*100));}
  });
  try{
    const result=await worker.recognize(canvas);
    return result.data.text.trim();
  }finally{await worker.terminate();}
}
export function inkCanvas(strokes,width,height){
  const canvas=document.createElement("canvas");
  canvas.width=Math.max(1,Math.ceil(width));canvas.height=Math.max(1,Math.ceil(height));
  const c=canvas.getContext("2d");c.fillStyle="white";c.fillRect(0,0,canvas.width,canvas.height);
  c.lineCap="round";c.lineJoin="round";c.strokeStyle="#101010";c.fillStyle="#101010";
  for(const s of strokes){
    if(!s.points?.length||s.highlight)continue;
    c.lineWidth=Math.max(2,s.width||2);c.beginPath();c.moveTo(s.points[0].x,s.points[0].y);
    for(const p of s.points.slice(1))c.lineTo(p.x,p.y);
    if(s.points.length===1)c.lineTo(s.points[0].x+.1,s.points[0].y);
    c.stroke();
  }
  return canvas;
}
