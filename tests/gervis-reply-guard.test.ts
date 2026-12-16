import test from "node:test";
import assert from "node:assert/strict";
import { ReplyGuard } from "../src/lib/voice/reply-guard.ts";

for (const rate of [16000, 24000, 44100, 48000]) {
  const dt = 2048 / rate;
  const tone = (level: number, hz = 220) => {
    const data = new ArrayBuffer(4096);
    const v = new DataView(data);
    for(let i=0;i<2048;i++) v.setInt16(i*2,level*32767*Math.sin(i*2*Math.PI*hz/rate),true);
    return data;
  };
  test("GERVIS rejects clicks, steady hum and hiss at " + rate, () => {
    const silent = (data: ArrayBuffer) => assert.ok(new Uint8Array(data).every(v=>v===0));
    for (const signal of [tone(0.35),tone(0.2,50),tone(0.5,5000),tone(0.015)]) {
      const guard = new ReplyGuard(rate,true);
      for(let i=0;i<40;i++) {
        guard.capture(signal, i*dt, 10, silent);
        assert.equal(guard.canInterrupt(i*dt,10),false);
      }
    }
    const guard = new ReplyGuard(rate,true);
    for(let i=0;i<Math.floor(0.26/dt);i++)
      guard.capture(tone(i%2?0.12:0.65),i*dt,10,silent);
    guard.capture(tone(0),0.27,10,silent);
    assert.equal(guard.canInterrupt(0.27,10),false);
  });
  test("GERVIS preserves speech onset, waits for provider and resets at " + rate, () => {
    const guard = new ReplyGuard(rate,true);
    const input = Array.from({length:Math.ceil(0.32/dt)},(_,i)=>tone(i%2?0.12:0.25));
    const received: ArrayBuffer[] = [];
    const send = (frame:ArrayBuffer) => {if(new Uint8Array(frame).some(Boolean))received.push(frame)};
    input.forEach((frame,i)=>guard.capture(frame,i*dt,10,send));
    assert.deepEqual(received,input);
    assert.ok(guard.canInterrupt(input.length*dt,10));
    guard.reset();
    assert.equal(guard.canInterrupt(1,10),false);
    const quiet = tone(0.01);
    guard.capture(quiet,11,10,send);
    assert.equal(received.at(-1),quiet);
    const noEchoControl=new ReplyGuard(rate,false);
    noEchoControl.capture(quiet,10.05,10,send);
    assert.equal(received.length,input.length+1);
    noEchoControl.capture(quiet,10.2,10,send);
    assert.equal(received.length,input.length+2);
  });
}

test("short syllable gaps survive but separate clatters do not join", () => {
  function check(gap: number) {
    const guard = new ReplyGuard(48000,true);
    let at = 0;
    for(const level of [0.1,0.2,0.12,0.19,...Array(gap).fill(0),0.2,0.13,0.23,0.15]){
      const data = new ArrayBuffer(4096);
      const view = new DataView(data);
      for(let i=0;i<2048;i++)view.setInt16(i*2,level*32767*Math.sin(i*2*Math.PI*180/48000),true);
      guard.capture(data,at,10,()=>{});
      at+=2048/48000;
    }
    return guard.canInterrupt(at,10);
  }
  assert.ok(check(2));
  assert.equal(check(6),false);
});
