import {locate} from './areas.mjs';
import {areaService} from './region-service.mjs';
const gis='/analytics/oahu-neighborhoods.geojson';
const captions={
  en:'Share my approximate area for TOTOYA visit statistics (optional). My location stays on this device.',
  ja:'おおよその訪問地区を集計に提供する（任意）。正確な位置情報は端末内で処理します。',
  es:'Compartir mi zona aproximada para las estadísticas de TOTOYA (opcional). La ubicación exacta se procesa en este dispositivo.',
  fr:'Partager mon quartier approximatif pour les statistiques TOTOYA (facultatif). La position exacte est traitée sur cet appareil.',
  ko:'대략적인 방문 지역을 TOTOYA 통계에 제공하기 (선택). 정확한 위치는 이 기기에서 처리합니다.',
  'zh-Hans':'自愿向 TOTOYA 提供大致到访地区用于统计。精确位置在本设备上处理。',
  'zh-Hant':'自願向 TOTOYA 提供大致到訪地區用於統計。精確位置在本裝置上處理。'
};
const requestOptions={credentials:'omit',referrerPolicy:'no-referrer'};

async function requestToken(){
  const ready=await fetch(areaService+'/ready',{...requestOptions,cache:'no-store',signal:AbortSignal.timeout(6500)});
  if(!ready.ok)return '';
  const result=await ready.json();
  return result.version===1 && typeof result.token==='string' ? result.token : '';
}

export async function install({button,sessionId,allowed}) {
  if(!sessionId || !allowed())return;
  let token=await requestToken();
  if(!token || !allowed())return;
  const label=document.createElement('label'), box=document.createElement('input');
  box.type='checkbox';
  label.style.cssText='display:block;font-size:0.9rem;margin:0.7rem 0;line-height:1.5';
  label.append(box,' '+(captions[document.documentElement.lang]||captions.en));
  button.parentElement.after(label);
  let busy=false, done=false, revision=0;
  window.totoyaAreaAccuracyWanted=()=>box.checked&&!done&&allowed();
  box.addEventListener('change',()=>revision++);
  window.addEventListener('totoya:analytics-preference',()=>{box.checked=false;revision++;label.hidden=true});
  window.totoyaVisitArea=async coords=>{
    if(busy||done||!box.checked||!allowed()) return;
    busy=true;
    const selected=revision, valid=()=>box.checked&&allowed()&&revision===selected;
    try {
      // The GIS request always downloads the same island-wide geometry. No position in its URL or body.
      const resp=await fetch(gis,{...requestOptions,cache:'force-cache',signal:AbortSignal.timeout(15000)});
      if(!resp.ok) return;
      const map=await resp.json();
      if(!Array.isArray(map.features)||!map.features.length||map.exceededTransferLimit||map.properties?.exceededTransferLimit) return;
      const area=locate(coords,map.features);
      const payload=JSON.stringify({sessionId,...area});
      const send=()=>fetch(areaService+'/visit',{...requestOptions,method:'POST',
        headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
        body:payload,signal:AbortSignal.timeout(6000)});
      if(!valid())return;
      let result=await send();
      if(result.status===401 && valid()){
        token=await requestToken();
        if(!token || !valid())return;
        result=await send();
      }
      if(result.ok)done=true;
    } catch { /* The nearest-store feature works independently of analytics. */ } finally {busy=false;}
  };
}
