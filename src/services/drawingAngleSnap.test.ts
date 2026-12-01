import assert from 'node:assert/strict';
import {snapDrawingAngle,interpolateDrawingTime} from './drawingAngleSnap';
const a={x:100,y:100};
const vectors=[[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1],[0,-1],[1,-1]];
for(let i=0;i<8;i++){
  for(const offset of [-21,-9,0,9,21]){
    const angle=(i*45+offset)*Math.PI/180;
    const p=snapDrawingAngle(a,{x:a.x+100*Math.cos(angle),y:a.y+100*Math.sin(angle)});
    const [x,y]=vectors[i],dx=p.x-a.x,dy=p.y-a.y;
    assert.ok(Math.abs(dx*y-dy*x)<1e-9);
    assert.ok(dx*x+dy*y>0);
  }
}
assert.deepEqual(snapDrawingAngle(a,{x:140,y:130}),{x:135,y:135});
assert.deepEqual(snapDrawingAngle(a,a),a);
const times=[{time:60},{time:120},{time:240},{time:300}];
const coordinates=new Map([[60,20],[120,30],[240,40],[300,50]]);
const x=(t:number)=>coordinates.get(t)??null;
assert.equal(interpolateDrawingTime(35,times,x),180);
assert.equal(interpolateDrawingTime(25,times,x),90);
assert.equal(interpolateDrawingTime(55,times,x),330);
assert.equal(interpolateDrawingTime(15,times,x),30);
assert.equal(interpolateDrawingTime(31.25,times,x),135);
assert.equal(interpolateDrawingTime(30,[times[0]],x),null);
console.log('Drawing Shift snap: all eight directions, fractional timestamps, missing-bar gaps and extrapolation passed.');
