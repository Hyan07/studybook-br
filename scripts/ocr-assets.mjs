import {mkdir,cp,readdir} from "node:fs/promises";
await mkdir("ocr/core",{recursive:true});await mkdir("ocr/lang",{recursive:true});
await cp("node_modules/tesseract.js/dist/worker.min.js","ocr/worker.min.js");
for(const f of await readdir("node_modules/tesseract.js-core")){
  if(/\.wasm(?:\.js)?$/.test(f)||/^LICENSE/.test(f))await cp("node_modules/tesseract.js-core/"+f,"ocr/core/"+f);
}
await cp("node_modules/@tesseract.js-data/por/4.0.0_best_int/por.traineddata.gz","ocr/lang/por.traineddata.gz");
for(const [src,dest] of [["node_modules/tesseract.js/LICENSE","ocr/LICENSE-tesseract.txt"],["node_modules/@tesseract.js-data/por/LICENSE","ocr/LICENSE-por.txt"]]){
  try{await cp(src,dest);}catch{}
}
