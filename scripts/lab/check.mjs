import { randomBytes } from 'node:crypto';

/** Random bytes cannot be compressed on the way, so the time tells the real speed of the connection. */
export const SAMPLE = randomBytes(4_000_000);

/** A page that tells a slow connection from a browser without graphics acceleration. */
export const CHECK_PAGE = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>접속 점검</title>
<style>body{margin:0;background:#e8edf0;color:#12324d;font:16px/1.6 system-ui,sans-serif}main{max-width:36rem;margin:2rem auto;background:#fff;border:1px solid #c9d3da;padding:1.5rem}h1{font-size:1.15rem;margin:0 0 1rem}td{padding:.3rem 1rem .3rem 0;vertical-align:top}td:first-child{white-space:nowrap;color:#4d5f6e}#v{margin:1rem 0;padding:.75rem;background:#eef4f4;border-left:3px solid #0f7b7b}</style></head>
<body><main><h1>접속 점검</h1><table><tbody id="t"></tbody></table><p id="v" role="status">측정 중입니다…</p><a href="/">사이트로 돌아가기</a></main>
<script>
const row=(k,v)=>{const r=document.getElementById('t').insertRow();r.insertCell().textContent=k;r.insertCell().textContent=v};
(async()=>{const say=(s)=>{document.getElementById('v').textContent=s};try{
let best=1e9;for(let i=0;i<8;i++){const t=performance.now();await(await fetch('/check/ping',{cache:'no-store'})).text();best=Math.min(best,performance.now()-t)}
const t=performance.now(),r=(await fetch('/check/data',{cache:'no-store'})).body.getReader();let n=0;for(;;){const {done,value}=await r.read();if(done)break;n+=value.length;if(performance.now()-t>20000){r.cancel();break}}
const s=(performance.now()-t)/1000,mbps=n*8/1e6/s;
const gl=document.createElement('canvas').getContext('webgl2'),x=gl&&gl.getExtension('WEBGL_debug_renderer_info'),g=gl?String(gl.getParameter(x?x.UNMASKED_RENDERER_WEBGL:gl.RENDERER)):'없음',soft=!gl||/swiftshader|llvmpipe|basic render|software/i.test(g);
row('속도',mbps.toFixed(1)+' Mbps');row('응답 시간',best.toFixed(0)+' ms');row('첫 화면 예상 전송',(2.8*8/mbps).toFixed(1)+'초');row('그래픽',g);
const m=[];if(mbps<20)m.push('두 컴퓨터 사이의 연결이 느립니다. 두 컴퓨터를 유선으로 연결하거나 같은 공유기에 연결해 보십시오.');else if(best>80)m.push('응답이 늦습니다. VPN이나 보안 프로그램을 확인하십시오.');
if(soft)m.push('이 브라우저는 그래픽 가속을 쓰지 않아 지도가 느립니다. Chrome이나 Edge의 설정 > 시스템에서 "가능한 경우 그래픽 가속 사용"을 켜고 다시 시작하십시오.');
say(m.length?m.join(' '):'연결과 그래픽은 정상입니다. 브라우저 확장 프로그램이나 백신의 웹 검사가 원인일 수 있습니다.');
}catch(e){say('측정하지 못했습니다: '+e.message)}})();
</script></body></html>`;
