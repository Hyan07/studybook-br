import {test} from "node:test";
import assert from "node:assert/strict";
import {PDFDocument,addInk,listInk,eraseInk,moveInk,appendPDF,reorderPage,addPaper,addTextNote,name,sameBytes} from "../src/pdf.mjs";
const stroke={points:[{x:30,y:40,p:.2},{x:65,y:70,p:.8}],width:3,color:"#2355cc"};
test("anotação nativa sobrevive a salvamento e reabertura; AP, InkList, cor e pressão",async()=>{
 const d=await PDFDocument.create();const p=d.addPage([200,300]);addInk(d,p,stroke);
 const reopened=await PDFDocument.load(await d.save());const q=reopened.getPage(0);
 const ink=listInk(q);assert.equal(ink.length,1);assert.equal(ink[0].color,stroke.color);assert.equal(ink[0].strokes[0][0].p,.2);
 const a=q.node.lookup(name("Annots")).lookup(0);
 assert.equal(a.get(name("Subtype")).toString(),"/Ink");assert.ok(a.has(name("AP")));assert.ok(a.has(name("InkList")));
});
test("mover, apagar, juntar e reorganizar preservam tinta",async()=>{
 const a=await PDFDocument.create();a.addPage([100,100]);
 const b=await PDFDocument.create();const p=b.addPage([200,300]);addInk(b,p,stroke);
 await appendPDF(a,b);assert.equal(a.getPageCount(),2);reorderPage(a,1,0);
 let c=await PDFDocument.load(await a.save());assert.equal(c.getPage(0).getWidth(),200);
 let q=c.getPage(0);assert.equal(listInk(q).length,1);
 assert.ok(moveInk(c,q,listInk(q)[0],5,7));assert.equal(listInk(q)[0].strokes[0][0].x,35);
 assert.equal(eraseInk(q,[{x:35,y:47}],3),1);assert.equal(listInk(q).length,0);
});
test("papéis e texto nativo",async()=>{
 const d=await PDFDocument.create();const p=addPaper(d,0,"quadriculado");
 await addTextNote(d,p,{x:30,y:500,text:"Revisão",size:12,color:"#111111"});
 const c=await PDFDocument.load(await d.save());
 assert.equal(c.getPageCount(),1);assert.equal(c.getPage(0).node.lookup(name("Annots")).lookup(0).get(name("Subtype")).toString(),"/FreeText");
 assert.ok(sameBytes(new Uint8Array([1,2]),new Uint8Array([1,2])));assert.ok(!sameBytes(new Uint8Array([1]),new Uint8Array([2])));
});
