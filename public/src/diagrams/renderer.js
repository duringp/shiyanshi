'use strict';
// Runs only inside an opaque-origin sandbox. No access to cookies, parent DOM or network APIs.
let diagramBusy=false;
window.addEventListener('message',async event=>{
  if(event.source!==parent||event.data?.type!=='lab-diagram-render'||diagramBusy)return;
  const {id,source}=event.data;
  if(typeof id!=='string'||typeof source!=='string'||source.length>12000)return;
  diagramBusy=true;const canvas=document.querySelector('#canvas');
  try{
    // Site settings are authoritative; ignore per-post configuration/frontmatter.
    const code=source.replace(/^\s*---\s*\n[\s\S]*?\n---\s*\n/,'').replace(/%%\{[\s\S]*?\}%%/g,'');
    mermaid.initialize({startOnLoad:false,securityLevel:'strict',suppressErrorRendering:true,maxTextSize:12000,maxEdges:200,
      htmlLabels:false,flowchart:{htmlLabels:false,useMaxWidth:false},theme:'base',fontFamily:'Arial, Microsoft YaHei, sans-serif',
      themeVariables:{fontFamily:'Arial, Microsoft YaHei, sans-serif',fontSize:'15px',primaryColor:'#f5f7fa',primaryTextColor:'#202123',primaryBorderColor:'#adb5c2',lineColor:'#687184',secondaryColor:'#edf4ff',tertiaryColor:'#fafafa',background:'#ffffff'},
      secure:['secure','securityLevel','startOnLoad','maxTextSize','maxEdges','suppressErrorRendering','dompurifyConfig','htmlLabels','flowchart']});
    const rendered=await mermaid.render('diagram-'+id.replace(/[^a-z0-9]/gi,''),code,canvas);
    const parsed=new DOMParser().parseFromString(rendered.svg,'image/svg+xml');const svg=parsed.documentElement;
    if(svg.localName!=='svg'||parsed.querySelector('parsererror'))throw Error('invalid SVG');
    const bounds=(svg.getAttribute('viewBox')||'').split(/[ ,]+/).map(Number);
    const width=Math.max(1,Math.min(12000,bounds[2]||800)),height=Math.max(1,Math.min(30000,bounds[3]||600));
    svg.setAttribute('width',String(width));svg.setAttribute('height',String(height));svg.removeAttribute('style');
    parent.postMessage({type:'lab-diagram-result',id,svg:new XMLSerializer().serializeToString(svg)},event.origin);
  }catch(error){parent.postMessage({type:'lab-diagram-result',id,error:'图表语法暂时无法解析，请检查 Mermaid 源码。'},event.origin);}
  finally{canvas.replaceChildren();diagramBusy=false;}
});
parent.postMessage({type:'lab-diagram-ready'},'*');
