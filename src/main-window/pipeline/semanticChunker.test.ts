import {describe,it,expect} from "vitest";
import {readColumns,semanticChunks,textPages} from "./semanticChunker";
import {extractPages} from "./external";
import {prioritize} from "../../shared/study/intervalPicker";
import {auditGeneratedCards} from "./cardAudit";
import type {CardRecord} from "../../shared/types";
describe("courseware fixtures",()=>{
 it("orders two columns after a full-width heading",()=>{
 const box=(str:string,x:number,y:number,width=60)=>({str,transform:[1,0,0,1,x,y],width,height:10});
 const items=[box("Heading",0,200,220),...[1,2,3].flatMap(i=>[box("R"+i,160,200-20*i),box("L"+i,0,200-20*i)])];
 expect(readColumns(items)).toBe("Heading\nL1\nL2\nL3\nR1\nR2\nR3");
 });
 it("keeps continuous titles together without losing pages",()=>{
 const pages=textPages("# A\nOne\n# B (1/2)\nTwo\n# B (2/2)\nThree");
 const split=semanticChunks(pages,2);
 expect(split.map(a=>a.length)).toEqual([1,2]);
 expect(split.flat()).toEqual(pages);
 });
 it("handles four parser outputs, blanks and ambiguous page counts",()=>{
 for(const doc of [{pages:[{index:0,markdown:"a"},{index:1,markdown:"b"}]},{document:{md_content:"a<!--page_break-->b"}},{results:{doc:{content_list:[{page_idx:0,text:"a"},{page_idx:1,text:"b"}]}}},{markdown:"{0}----------a{1}----------b"}])expect([...extractPages(doc,2).values()]).toEqual(["a","b"]);
 expect(extractPages({markdown:"unmarked"},2).size).toBe(0);
 expect(()=>extractPages({pages:[{pageNumber:3,text:"c"}]},2)).toThrow();
 });
 it("flags duplicates, long prompts and broken math",()=>{
 const c={question:"$"+"a".repeat(190),cardType:"mcq",options:["A","A","B","C"],correctOptionIndex:0} as CardRecord;
 expect(auditGeneratedCards([c,c],true)[1].tags).toEqual(expect.arrayContaining(["Long prompt","Duplicate","Math delimiters","Weak options"]));
 });
 it("prefers short answers within one due date",()=>{
 const list=["a","b","c"].map((id,i)=>({id,cardType:"mcq" as const,dueAt:i===2?"2026-01-02":"2026-01-01",flaggedForReview:false}));
 expect(prioritize(list,[["a","mcq",30000],["b","mcq",5000]],10).map(c=>c.id)).toEqual(["b","a","c"]);
 });
});
