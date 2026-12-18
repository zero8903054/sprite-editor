'use strict';
const $=id=>document.getElementById(id), DIRS=['front','left','right','back'];
const TOOL_LABELS={brush:'畫筆',eraser:'橡皮擦',picker:'吸顏色',selection:'選取',paste:'貼上定位'};
const STORE='sprite-review-stable-v2-v1', VIEW_STORE='sprite-editor-view-v2', W=48, H=48, FRAME_BYTES=9216;
const imageCache=new Map(), documents=new Map(), documentPromises=new Map();
let manifest, characterIndex=0, directionIndex=0, frame=0, playing=true, compare=false;
let speed=1, zoom=6, showGrid=false, editing=false, tool='brush', brushSize=1, brushColor='#000000';
let previousTime=0, elapsed=0, renderToken=0, cards=[], timelineCanvases=[], activeStroke=null;
let pixelSelection=null, selectionDrag=null, pixelClipboard=null, pastePosition=null;
let records={}, storageAvailable=true, draftDb=null, draftStorageAvailable=true, writeQueue=Promise.resolve(), pendingWrites=0;
let exportBusy=false, prepareBusy=false, driveBusy=false, driveAuth=null, driveUi=null, driveConfig={}, savedView=null, exportResultsSignature='';
const currentCharacter=()=>manifest.characters[characterIndex];
const currentDirection=()=>DIRS[directionIndex];
const currentAsset=()=>currentCharacter().directions[currentDirection()];
const currentKey=()=>`${currentCharacter().id}:${currentDirection()}`;
const canonicalDirection=direction=>direction==='right'?'left':direction;
const documentKey=(character,direction)=>`${character.id}:${canonicalDirection(direction)}`;
const activeDocument=()=>manifest?documents.get(documentKey(currentCharacter(),currentDirection())):null;
const currentRecord=()=>records[currentKey()]||{};
const frameCount=()=>activeDocument()?.doc.frames.length||manifest?.frame_count||8;
const safeFrame=count=>((frame%count)+count)%count;
const isSide=()=>currentDirection()==='left'||currentDirection()==='right';
try{const saved=JSON.parse(localStorage.getItem(STORE)||'{}');if(saved&&typeof saved==='object'&&!Array.isArray(saved))records=saved;savedView=JSON.parse(localStorage.getItem(VIEW_STORE)||'null');}catch{storageAvailable=false;}
function persistReviews(){try{localStorage.setItem(STORE,JSON.stringify(records));}catch{storageAvailable=false;$('storage-note').textContent='這個瀏覽器無法儲存紀錄。離開前請複製問題清單。';}}
function persistView(){if(!manifest)return;try{localStorage.setItem(VIEW_STORE,JSON.stringify({character:currentCharacter().id,direction:currentDirection(),frame:safeFrame(frameCount()),zoom,speed}));}catch{}}
function tell(message){$('message').textContent=message;}
function editorTell(message){$('editor-message').textContent=message;}
function getImage(path){if(!imageCache.has(path))imageCache.set(path,new Promise((resolve,reject)=>{const image=new Image();image.onload=()=>resolve(image);image.onerror=()=>{imageCache.delete(path);reject(new Error('image load failed'));};image.src='./assets/'+path;}));return imageCache.get(path);}
function openDraftDb(){return new Promise(resolve=>{
  if(!window.indexedDB){draftStorageAvailable=false;resolve(null);return;}
  let request;try{request=indexedDB.open('sprite-pixel-editor',2);}catch{draftStorageAvailable=false;resolve(null);return;}
  request.onupgradeneeded=()=>{const db=request.result;if(!db.objectStoreNames.contains('documents'))db.createObjectStore('documents',{keyPath:'key'});if(!db.objectStoreNames.contains('remoteBaselines'))db.createObjectStore('remoteBaselines',{keyPath:'key'});};
  request.onsuccess=()=>{const db=request.result;db.onversionchange=()=>{db.close();draftStorageAvailable=false;};resolve(db);};request.onerror=request.onblocked=()=>{draftStorageAvailable=false;resolve(null);};
});}
function readStore(storeName,key){return new Promise(resolve=>{if(!draftDb||!draftDb.objectStoreNames.contains(storeName)){resolve(null);return;}try{const transaction=draftDb.transaction(storeName,'readonly'),request=transaction.objectStore(storeName).get(key);request.onsuccess=()=>resolve(request.result||null);request.onerror=()=>resolve(null);}catch{resolve(null);}});}
function writeStore(storeName,value,remove){return new Promise((resolve,reject)=>{if(!draftDb||!draftDb.objectStoreNames.contains(storeName)){reject(new Error('draft storage unavailable'));return;}try{const transaction=draftDb.transaction(storeName,'readwrite'),store=transaction.objectStore(storeName);if(remove)store.delete(value.key);else store.put(value);transaction.oncomplete=resolve;transaction.onerror=()=>reject(transaction.error);transaction.onabort=()=>reject(transaction.error||new Error('draft write aborted'));}catch(error){reject(error);}});}
const readDraft=key=>readStore('documents',key), writeDraft=(value,remove)=>writeStore('documents',value,remove);
const readBaseline=key=>readStore('remoteBaselines',key), writeBaseline=value=>writeStore('remoteBaselines',value,false).catch(()=>{});
function imageFromBytes(bytes){return new Promise((resolve,reject)=>{const url=URL.createObjectURL(new Blob([bytes],{type:'image/png'})),img=new Image();img.onload=()=>{URL.revokeObjectURL(url);resolve(img);};img.onerror=()=>{URL.revokeObjectURL(url);reject(new Error('png decode failed'));};img.src=url;});}
function saveDocument(record){
  const version=++record.saveVersion,remove=!record.dirty,snapshot={key:record.storageKey,sourceHash:record.sourceHash,width:W,height:H,frames:record.doc.frames.map(pixels=>pixels.slice().buffer),updatedAt:Date.now()};record.saveState='pending';pendingWrites++;updateEditorState();
  const operation=writeQueue.then(()=>writeDraft(snapshot,remove));writeQueue=operation.catch(()=>{});
  operation.then(()=>{if(record.saveVersion===version)record.saveState=remove?'original':'saved';}).catch(()=>{if(record.saveVersion===version)record.saveState='failed';}).finally(()=>{pendingWrites--;if(record===activeDocument())updateEditorState();});
}
function framesFromImage(image){const width=image.naturalWidth||image.width,height=image.naturalHeight||image.height,count=width/W;if(height!==H||!Number.isInteger(count)||count<1||count>64)throw new Error('Invalid sprite sheet dimensions');const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;const context=canvas.getContext('2d',{willReadFrequently:true});context.drawImage(image,0,0);const frames=[];for(let i=0;i<count;i++)frames.push(context.getImageData(i*W,0,W,H).data.slice());return frames;}
async function ensureDocument(character,direction){
  const key=documentKey(character,direction);if(documents.has(key))return documents.get(key);if(documentPromises.has(key))return documentPromises.get(key);
  const request=(async()=>{
    const canonical=canonicalDirection(direction),asset=character.directions[canonical],sourceHash=asset.source_sha256||`${manifest.revision}:${asset.sheet}`;
    const storageKey=`${manifest.revision}:${key}`,remoteBaseline=await readBaseline(storageKey);
    let originalFrames,baselineSource='static',baselineHash=sourceHash;
    if(remoteBaseline&&remoteBaseline.pngBytes instanceof ArrayBuffer){try{originalFrames=framesFromImage(await imageFromBytes(remoteBaseline.pngBytes));baselineSource='drive';baselineHash=remoteBaseline.pngMd5||sourceHash;}catch{originalFrames=null;}}
    if(!originalFrames)originalFrames=framesFromImage(await getImage(asset.sheet));
    const draft=await readDraft(storageKey);let initial=originalFrames;
    if(draft&&(draft.sourceHash===sourceHash||draft.sourceHash===baselineHash)&&Array.isArray(draft.frames)&&draft.frames.length>=1&&draft.frames.length<=64&&draft.frames.every(buffer=>buffer instanceof ArrayBuffer&&buffer.byteLength===FRAME_BYTES))initial=draft.frames.map(buffer=>new Uint8ClampedArray(buffer));
    const doc=new PixelCore.Document(W,H,initial,{baselineFrames:originalFrames}),record={key,character,canonical,doc,originalFrames,sourceHash,baselineHash,baselineSource,remoteBaseline,storageKey,dirty:doc.changed,saveVersion:0,saveState:doc.changed?'saved':'original',renderCanvases:[],exportFiles:[],exportVersion:0,pendingDrive:null};
    const prepared=await readDraft(`drive-overwrite-v1:${storageKey}`);
    if(prepared?.sourceHash===sourceHash&&prepared.blob instanceof Blob&&Array.isArray(prepared.frames)&&prepared.frames.length>=1&&prepared.frames.length<=64&&prepared.frames.every(buffer=>buffer instanceof ArrayBuffer&&buffer.byteLength===FRAME_BYTES))record.pendingDrive={...prepared,url:URL.createObjectURL(prepared.blob),persisted:true,stale:!sameFrames(doc.frames,prepared.frames)};
    documents.set(key,record);return record;
  })();documentPromises.set(key,request);try{return await request;}finally{documentPromises.delete(key);}
}
function resetClock(){elapsed=0;previousTime=0;}
function setPlaying(value){if(value){finishStroke();clearPixelSelection();}playing=value;resetClock();$('play').textContent=value?'暫停':'播放';$('play').setAttribute('aria-label',value?'暫停動畫':'播放動畫');$('play-state').textContent=value?'播放中':'已暫停';$('play-state').classList.toggle('paused',!value);if(!value)persistView();else{draw();updateEditorState();}}
function setFrame(value){finishStroke();clearPixelSelection();frame=compare?value:((value%frameCount())+frameCount())%frameCount();if(activeDocument())activeDocument().doc.selectedIndex=safeFrame(frameCount());resetClock();draw();updatePalette();updateEditorState();persistView();}
function sourceCanvas(record,index){const i=((index%record.doc.frames.length)+record.doc.frames.length)%record.doc.frames.length;let canvas=record.renderCanvases[i];if(!canvas){canvas=document.createElement('canvas');canvas.width=W;canvas.height=H;record.renderCanvases[i]=canvas;}canvas.getContext('2d').putImageData(new ImageData(record.doc.frames[i],W,H),0,0);return canvas;}
function paint(canvas,record,index,multiplier,mirror=false,grid=false){
  const width=W*multiplier,height=H*multiplier;if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;}
  const context=canvas.getContext('2d');context.imageSmoothingEnabled=false;context.clearRect(0,0,width,height);context.save();if(mirror){context.translate(width,0);context.scale(-1,1);}context.drawImage(sourceCanvas(record,index),0,0,width,height);context.restore();
  if(grid&&multiplier>=3){context.strokeStyle='rgba(34,61,72,.23)';context.lineWidth=1;context.beginPath();for(let n=1;n<48;n++){const p=n*multiplier+.5;context.moveTo(p,0);context.lineTo(p,height);context.moveTo(0,p);context.lineTo(width,p);}context.stroke();}
}
function draw(){cards.forEach(card=>{if(card.record){paint(card.canvas,card.record,frame,card.scale,card.direction==='right',showGrid);drawPixelSelection(card);card.sizeLabel.textContent=`${card.scale}× · ${safeFrame(card.record.doc.frames.length)+1}/${card.record.doc.frames.length}`;}});$('frame-counter').textContent=`第 ${safeFrame(frameCount())+1} / ${frameCount()} 格`;timelineCanvases.forEach((item,index)=>item.button.setAttribute('aria-pressed',String(index===safeFrame(frameCount()))));}
function fitCanvases(){cards.forEach(card=>{const styles=getComputedStyle(card.wrap),available=card.wrap.clientWidth-parseFloat(styles.paddingLeft)-parseFloat(styles.paddingRight);card.scale=Math.max(1,Math.min(zoom,Math.floor(available/W)));card.canvas.style.width=`${card.scale*W}px`;card.canvas.style.height=`${card.scale*H}px`;});draw();}
function updateSelection(){
  const character=currentCharacter(),direction=currentDirection();$('character').value=String(characterIndex);$('character-title').textContent=character.name;$('sequence').textContent=compare?`${characterIndex+1} / ${manifest.character_count} 隻`:`${characterIndex*4+directionIndex+1} / ${manifest.animation_count}`;
  $('previous').textContent=compare?'上一隻':'上一張';$('next').textContent=compare?'下一隻':'下一張';document.querySelectorAll('[data-direction]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.direction===direction)));
  cards.forEach(card=>{card.element.classList.toggle('selected',card.direction===direction);if(compare)card.element.setAttribute('aria-pressed',String(card.direction===direction));});$('filename').textContent=currentAsset().filename;$('png-link').href=currentAsset().png_url;$('gif-link').href=currentAsset().gif_url;updateReview();updateEditorState();
}
function updateReview(){const record=currentRecord();$('review-target').textContent=`目前記錄：${currentCharacter().name} · ${currentAsset().label}`;$('mark-pass').setAttribute('aria-pressed',String(record.status==='pass'));$('mark-issue').setAttribute('aria-pressed',String(record.status==='issue'));if(document.activeElement!==$('note'))$('note').value=record.note||'';let count=0;for(const character of manifest.characters)for(const dir of DIRS)if(records[`${character.id}:${dir}`]?.status)count++;$('review-progress').textContent=`${count} / ${manifest.animation_count}`;for(const card of cards){const item=records[`${currentCharacter().id}:${card.direction}`];card.label.textContent=manifest.direction_labels[card.direction]+(item?.status==='pass'?' · 通過':item?.status==='issue'?' · 有問題':'');}}
function updateEditorState(){
  const record=activeDocument(),doc=record?.doc,count=doc?.frames.length||manifest?.frame_count||8;
  $('edit-toggle').textContent=editing?'完成修正':'開始修正';$('edit-toggle').setAttribute('aria-pressed',String(editing));$('paint-options').hidden=!editing;$('brush-options').hidden=!editing;$('frame-actions').hidden=!editing;$('frame-help').hidden=!editing;$('compare').disabled=editing;$('stage').classList.toggle('editing',editing);$('stage').dataset.tool=tool;
  document.querySelectorAll('button[data-tool]').forEach(button=>{const selected=editing&&button.dataset.tool===tool;button.setAttribute('aria-pressed',String(selected));button.disabled=!doc;button.querySelector('.tool-state').textContent=selected?'使用中':editing?'點選切換':'點選使用';});$('current-tool').textContent=editing?`目前工具：${TOOL_LABELS[tool]}`:'目前：檢視模式';
  $('duplicate-frame').disabled=!doc||count>=64;$('delete-frame').disabled=!doc||count<=1;$('undo').disabled=!doc||!doc.undoStack.length;$('redo').disabled=!doc||!doc.redoStack.length;$('restore-source').disabled=!record?.dirty;$('export-png').disabled=!doc||exportBusy||prepareBusy||driveBusy;$('export-gif').disabled=!doc||exportBusy||prepareBusy||driveBusy;$('edit-toggle').disabled=!doc;
  $('edit-status').textContent=!record?'載入中…':record.dirty?(isSide()?'左右向已修正 · 同步鏡射':'已修正'):(record.baselineSource==='drive'?'已同步 Google Drive 最新版':'原始修正版');$('edit-status').classList.toggle('modified',!!record?.dirty);
  const toolHint={brush:'在角色上點選或拖曳上色。',eraser:'在角色上點選或拖曳，擦成透明。',picker:'點選角色上的顏色，吸取後會自動切回畫筆。',selection:'拖曳框選像素，再按「複製選取」。複製會包含透明像素。',paste:'點一下畫布，指定貼上區域的左上角；維持原像素大小，超出畫布會裁切，透明像素也會覆蓋。'};$('edit-hint').textContent=editing?toolHint[tool]+(isSide()?' 左右方向會同步鏡射。':''):'直接點選上方工具，就能開始修正。';
  $('animation-info').textContent=`原尺寸 48 × 48 px · ${count} 格循環\n1 倍速度：每格 0.1 秒`;
  const states={pending:'正在儲存草稿…',saved:'草稿已保存在這個瀏覽器。',failed:'自動儲存失敗，請匯出修正版保留修改。',original:'修正會自動保存在這個瀏覽器。'};$('draft-status').textContent=!draftStorageAvailable?'此瀏覽器無法儲存草稿，完成後請匯出修正版。':states[record?.saveState||'original'];$('draft-status').classList.toggle('save-error',record?.saveState==='failed'||!draftStorageAvailable);
  $('prepare-drive').disabled=!doc||exportBusy||prepareBusy||driveBusy;updateSelectionControls();renderExportResults();updateDrivePanel();
}
function renderTimeline(){const record=activeDocument();timelineCanvases=[];$('timeline').replaceChildren();if(!record)return;for(let i=0;i<record.doc.frames.length;i++){const button=document.createElement('button');button.className='frame-button';button.setAttribute('aria-label',`查看第 ${i+1} 格並暫停`);const canvas=document.createElement('canvas');canvas.setAttribute('aria-hidden','true');paint(canvas,record,i,1,currentDirection()==='right');const number=document.createElement('span');number.textContent=i+1;button.append(canvas,number);button.addEventListener('click',()=>{setPlaying(false);setFrame(i);});$('timeline').append(button);timelineCanvases.push({button,canvas});}draw();}
async function render(){
  clearPixelSelection();
  const token=++renderToken,character=currentCharacter(),directions=compare?DIRS:[currentDirection()];cards=[];timelineCanvases=[];$('timeline').replaceChildren();$('stage').replaceChildren();$('stage').classList.toggle('compare',compare);
  for(const direction of directions){
    const element=document.createElement('div');element.className='sprite-card';if(compare){element.tabIndex=0;element.setAttribute('role','button');element.setAttribute('aria-label',`選擇${manifest.direction_labels[direction]}作為檢查對象`);const select=()=>{finishStroke();clearPixelSelection();directionIndex=DIRS.indexOf(direction);if(activeDocument())activeDocument().doc.selectedIndex=safeFrame(frameCount());updateSelection();renderTimeline();updatePalette();persistView();};element.addEventListener('click',select);element.addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();event.stopPropagation();select();}});}
    const heading=document.createElement('div');heading.className='card-label';const label=document.createElement('span'),sizeLabel=document.createElement('small');label.textContent=manifest.direction_labels[direction];heading.append(label,sizeLabel);const wrap=document.createElement('div');wrap.className='canvas-wrap';const canvas=document.createElement('canvas');canvas.className='sprite-canvas';canvas.tabIndex=0;canvas.setAttribute('role','img');canvas.setAttribute('aria-label',`${character.name} ${manifest.direction_labels[direction]}步行動畫`);wrap.append(canvas);element.append(heading,wrap);$('stage').append(element);const card={element,wrap,canvas,label,sizeLabel,direction,scale:zoom,record:null};cards.push(card);wireCanvas(card);
  }
  updateSelection();fitCanvases();try{const currentCards=cards;await Promise.all(currentCards.map(async card=>{const record=await ensureDocument(character,card.direction);if(token===renderToken)card.record=record;}));if(token!==renderToken)return;if(!compare)frame=safeFrame(frameCount());activeDocument().doc.selectedIndex=safeFrame(frameCount());updateSelection();fitCanvases();renderTimeline();updatePalette();persistView();}catch(error){if(token===renderToken)editorTell('有圖片或草稿未能載入，請重新整理頁面再試。');}
}
function setColor(value){const normalized=value.trim();if(!/^#?[0-9a-f]{6}$/i.test(normalized)){editorTell('請輸入 6 位十六進位色碼，例如 #000000。');$('color-hex').value=brushColor;return false;}brushColor=('#'+normalized.replace('#','')).toUpperCase();$('brush-color').value=brushColor;$('color-hex').value=brushColor;return true;}
function colorRgba(){return [parseInt(brushColor.slice(1,3),16),parseInt(brushColor.slice(3,5),16),parseInt(brushColor.slice(5,7),16),255];}
function updatePalette(){
  const record=activeDocument();$('palette').replaceChildren();if(!record)return;const pixels=record.doc.frames[safeFrame(record.doc.frames.length)],counts=new Map();
  for(let i=0;i<pixels.length;i+=4){if(!pixels[i+3])continue;const hex='#'+[pixels[i],pixels[i+1],pixels[i+2]].map(value=>value.toString(16).padStart(2,'0')).join('').toUpperCase();counts.set(hex,(counts.get(hex)||0)+1);}
  const colors=[...counts].sort((a,b)=>b[1]-a[1]).slice(0,14).map(item=>item[0]);for(const color of ['#FFFFFF','#000000'])if(counts.has(color)&&!colors.includes(color))colors.unshift(color);
  for(const color of colors){const button=document.createElement('button');button.className='color-swatch';button.style.backgroundColor=color;button.title=color;button.setAttribute('aria-label',`使用顏色 ${color}`);button.addEventListener('click',()=>{setColor(color);selectTool('brush');});$('palette').append(button);}
}
function refreshThumbnail(index){const record=activeDocument(),thumbnail=timelineCanvases[index];if(record&&thumbnail)paint(thumbnail.canvas,record,index,1,currentDirection()==='right');}
function affectedReviewKeys(record){return record.canonical==='left'?[`${record.character.id}:left`,`${record.character.id}:right`]:[record.key];}
function afterChange(record,structural=false){
  if(structural)clearPixelSelection();
  record.dirty=record.doc.changed;record.renderCanvases=[];
  clearExportFiles(record);if(record.pendingDrive)record.pendingDrive.stale=!sameFrames(record.doc.frames,record.pendingDrive.frames);
  let reviewChanged=false;for(const key of affectedReviewKeys(record)){const review=records[key];if(!review)continue;if(review.status==='pass'){delete review.status;reviewChanged=true;}if(structural&&review.status==='issue'){review.frameNeedsReview=true;reviewChanged=true;}}
  if(reviewChanged)persistReviews();saveDocument(record);if(record===activeDocument()){if(!compare)frame=Math.max(0,Math.min(frame,record.doc.frames.length-1));record.doc.selectedIndex=safeFrame(record.doc.frames.length);renderTimeline();draw();updatePalette();updateReview();updateEditorState();persistView();}
}
function finishStroke(){
  if(!activeStroke)return;const stroke=activeStroke;activeStroke=null;const changed=stroke.record.doc.endStroke();try{if(stroke.card.canvas.hasPointerCapture(stroke.pointerId))stroke.card.canvas.releasePointerCapture(stroke.pointerId);}catch{}
  if(changed)afterChange(stroke.record);else updateEditorState();
}
function currentPixelSelection(){
  const record=activeDocument();return pixelSelection&&record&&pixelSelection.record===record&&pixelSelection.viewKey===currentKey()&&pixelSelection.frameIndex===safeFrame(record.doc.frames.length)?pixelSelection:null;
}
function clearPixelSelection(){
  const drag=selectionDrag;selectionDrag=null;pixelSelection=null;pastePosition=null;if(tool==='paste')tool='selection';
  if(drag)try{if(drag.card.canvas.hasPointerCapture(drag.pointerId))drag.card.canvas.releasePointerCapture(drag.pointerId);}catch{}
}
function selectionRect(start,end){
  const x0=Math.max(0,Math.min(W-1,start.x,end.x)),y0=Math.max(0,Math.min(H-1,start.y,end.y));
  const x1=Math.min(W-1,Math.max(0,start.x,end.x)),y1=Math.min(H-1,Math.max(0,start.y,end.y));
  return {x:x0,y:y0,width:x1-x0+1,height:y1-y0+1};
}
function updateSelectionControls(){
  const selected=currentPixelSelection(),record=activeDocument();$('copy-selection').disabled=!editing||!selected||!!selectionDrag;$('paste-selection').disabled=!record||!pixelClipboard;
  $('paste-selection').setAttribute('aria-pressed',String(editing&&tool==='paste'));$('clear-selection').disabled=!selected&&!selectionDrag&&tool!=='paste';
  const clipboardText=pixelClipboard?`剪貼內容 ${pixelClipboard.width} × ${pixelClipboard.height} px，可跨影格與角色貼上。`:'複製包含透明像素，貼上會一併覆蓋。';
  $('selection-status').textContent=tool==='paste'?`等待定位：點畫布指定左上角。${clipboardText}`:selected?`${selectionDrag?'框選中':'已選取'} ${selected.width} × ${selected.height} px（X ${selected.x+1} · Y ${selected.y+1}）。${clipboardText}`:clipboardText;
}
function drawPixelSelection(card){
  if(!editing||card.record!==activeDocument()||card.direction!==currentDirection())return;
  let rect=currentPixelSelection();
  if(tool==='paste'&&pastePosition&&pixelClipboard)rect={x:pastePosition.x,y:pastePosition.y,width:Math.min(pixelClipboard.width,W-pastePosition.x),height:Math.min(pixelClipboard.height,H-pastePosition.y)};
  if(!rect)return;const context=card.canvas.getContext('2d'),scale=card.scale,x=rect.x*scale,y=rect.y*scale,width=rect.width*scale,height=rect.height*scale;
  context.save();context.lineWidth=1;context.setLineDash([]);context.strokeStyle='#000000';context.strokeRect(x+.5,y+.5,Math.max(0,width-1),Math.max(0,height-1));
  context.strokeStyle=tool==='paste'?'#FFD36B':'#FFFFFF';context.setLineDash([Math.max(2,scale),Math.max(2,scale)]);context.strokeRect(x+.5,y+.5,Math.max(0,width-1),Math.max(0,height-1));
  if(width===1&&height===1){context.fillStyle=context.strokeStyle;context.fillRect(x,y,1,1);}context.restore();
}
function updateSelectionDrag(point){
  if(!selectionDrag)return;Object.assign(pixelSelection,selectionRect(selectionDrag.start,point));draw();updateSelectionControls();
}
function finishSelectionDrag(commit,event){
  const drag=selectionDrag;if(!drag)return;if(commit&&event)updateSelectionDrag(pointOnCanvas(event,drag.card));selectionDrag=null;
  try{if(drag.card.canvas.hasPointerCapture(drag.pointerId))drag.card.canvas.releasePointerCapture(drag.pointerId);}catch{}
  if(!commit)pixelSelection=null;draw();updateSelectionControls();if(commit&&pixelSelection)editorTell(`已選取 ${pixelSelection.width} × ${pixelSelection.height} px。按「複製選取」保留像素，包含透明區域。`);
}
function copyPixelSelection(){
  finishStroke();if(selectionDrag)finishSelectionDrag(true);const selected=currentPixelSelection();if(!selected)return;
  const source=selected.record.doc.frames[selected.frameIndex],pixels=new Uint8ClampedArray(selected.width*selected.height*4),mirror=currentDirection()==='right';
  for(let y=0;y<selected.height;y++)for(let x=0;x<selected.width;x++){const displayX=selected.x+x,documentX=mirror?W-1-displayX:displayX,offset=((selected.y+y)*W+documentX)*4;pixels.set(source.subarray(offset,offset+4),(y*selected.width+x)*4);}
  pixelClipboard={width:selected.width,height:selected.height,pixels};updateSelectionControls();editorTell(`已複製 ${selected.width} × ${selected.height} px，包含透明像素。可切換影格或角色，再按「貼上」。`);
}
function beginPaste(){
  if(!pixelClipboard||!activeDocument())return;finishStroke();clearPixelSelection();if(!editing)setEditing(true);setPlaying(false);tool='paste';pastePosition=null;updateEditorState();draw();editorTell('請點一下畫布，指定貼上區域的左上角。透明像素也會覆蓋；超出畫布的部分會裁切。');
}
function pastePixels(card,point){
  if(!pixelClipboard)return;const record=card.record,index=safeFrame(record.doc.frames.length),clip=pixelClipboard,mirror=card.direction==='right';
  record.doc.beginStroke(index);
  for(let y=0;y<clip.height;y++)for(let x=0;x<clip.width;x++){const displayX=point.x+x,destinationY=point.y+y;if(displayX<0||displayX>=W||destinationY<0||destinationY>=H)continue;const documentX=mirror?W-1-displayX:displayX,offset=(y*clip.width+x)*4;record.doc.paintLine(documentX,destinationY,documentX,destinationY,clip.pixels.subarray(offset,offset+4),1);}
  const changed=record.doc.endStroke();tool='selection';pastePosition=null;
  const left=Math.max(0,point.x),top=Math.max(0,point.y),right=Math.min(W,point.x+clip.width),bottom=Math.min(H,point.y+clip.height);
  pixelSelection=right>left&&bottom>top?{record,viewKey:currentKey(),frameIndex:index,x:left,y:top,width:right-left,height:bottom-top}:null;
  if(changed)afterChange(record);else{draw();updateEditorState();}editorTell(changed?'已貼上；可按一次「復原」還原整次貼上。':'已貼上，像素與原內容相同。');
}
function cancelPixelSelection(){finishStroke();clearPixelSelection();draw();updateEditorState();editorTell('已取消選取與貼上定位，剪貼內容仍保留。');}
function pointOnCanvas(event,card){const rect=card.canvas.getBoundingClientRect();const x=Math.floor((event.clientX-rect.left)*W/rect.width),y=Math.floor((event.clientY-rect.top)*H/rect.height);return {x,y,inside:x>=0&&x<W&&y>=0&&y<H,documentX:card.direction==='right'?W-1-x:x};}
function wireCanvas(card){
  const canvas=card.canvas;
  canvas.addEventListener('pointerdown',event=>{
    if(!card.record||event.button!==0)return;canvas.focus({preventScroll:true});if(!editing)return;event.preventDefault();finishStroke();setPlaying(false);const point=pointOnCanvas(event,card);if(!point.inside)return;
    frame=safeFrame(card.record.doc.frames.length);card.record.doc.selectedIndex=frame;
    if(tool==='selection'){clearPixelSelection();pixelSelection={record:card.record,viewKey:currentKey(),frameIndex:frame,...selectionRect(point,point)};selectionDrag={card,pointerId:event.pointerId,start:point};canvas.setPointerCapture(event.pointerId);draw();updateSelectionControls();editorTell('');return;}
    if(tool==='paste'){pastePixels(card,point);return;}
    if(tool==='picker'){const pixels=card.record.doc.frames[frame],offset=(point.y*W+point.documentX)*4;if(!pixels[offset+3]){editorTell('這裡是透明像素，請點選有顏色的位置。');return;}setColor('#'+Array.from(pixels.slice(offset,offset+3),value=>value.toString(16).padStart(2,'0')).join(''));tool='brush';updateEditorState();editorTell(`已吸取 ${brushColor}，現在可以用畫筆上色。`);return;}
    card.record.doc.beginStroke(frame);activeStroke={record:card.record,card,pointerId:event.pointerId,frame,last:point,size:brushSize,rgba:tool==='eraser'?[0,0,0,0]:colorRgba()};canvas.setPointerCapture(event.pointerId);card.record.doc.paintLine(point.documentX,point.y,point.documentX,point.y,activeStroke.rgba,activeStroke.size);draw();refreshThumbnail(frame);editorTell('');
  });
  canvas.addEventListener('pointermove',event=>{const point=pointOnCanvas(event,card);if(editing)$('pixel-position').textContent=point.inside?`像素 X ${point.x+1} · Y ${point.y+1}`:'在畫面上點選或拖曳';
    if(selectionDrag){if(selectionDrag.pointerId===event.pointerId&&selectionDrag.card===card){event.preventDefault();updateSelectionDrag(point);}return;}
    if(editing&&tool==='paste'){pastePosition=point.inside?{x:point.x,y:point.y}:null;draw();return;}
    if(!activeStroke||activeStroke.pointerId!==event.pointerId||activeStroke.card!==card)return;event.preventDefault();const stroke=activeStroke;stroke.record.doc.paintLine(stroke.last.documentX,stroke.last.y,point.documentX,point.y,stroke.rgba,stroke.size);stroke.last=point;draw();refreshThumbnail(stroke.frame);});
  canvas.addEventListener('pointerup',event=>{if(selectionDrag?.pointerId===event.pointerId&&selectionDrag.card===card)finishSelectionDrag(true,event);if(activeStroke?.pointerId===event.pointerId)finishStroke();});
  canvas.addEventListener('pointercancel',event=>{if(selectionDrag?.pointerId===event.pointerId&&selectionDrag.card===card)finishSelectionDrag(false);if(activeStroke?.pointerId===event.pointerId)finishStroke();});
  canvas.addEventListener('lostpointercapture',event=>{if(selectionDrag?.pointerId===event.pointerId&&selectionDrag.card===card&&!canvas.hasPointerCapture(event.pointerId))finishSelectionDrag(false);if(activeStroke?.pointerId===event.pointerId)finishStroke();});
  canvas.addEventListener('pointerleave',()=>{if(!activeStroke&&!selectionDrag)$('pixel-position').textContent='在畫面上點選或拖曳';if(tool==='paste'){pastePosition=null;draw();}});
}
function setEditing(value){finishStroke();clearPixelSelection();frame=safeFrame(frameCount());editing=value;if(value){setPlaying(false);compare=false;$('compare').checked=false;showGrid=true;$('grid').checked=true;if(zoom<6){zoom=6;$('zoom').value='6';}}updateEditorState();render();editorTell(value?'選擇工具後，直接點選或拖曳角色上的像素。':'已離開修正模式，可以播放檢查。');}
function selectTool(nextTool){if(!TOOL_LABELS[nextTool]||nextTool==='paste'||!activeDocument())return;finishStroke();clearPixelSelection();tool=nextTool;if(!editing)setEditing(true);else{setPlaying(false);updateEditorState();draw();}editorTell(`已切換為${TOOL_LABELS[nextTool]}。`);}
function changeFrames(action){
  finishStroke();setPlaying(false);const record=activeDocument();if(!record)return;const before=record.doc.frames.length;
  if(action==='duplicate'){if(before>=64){editorTell('每組最多可保留 64 格。');return;}frame=record.doc.duplicateFrame(frame);}
  else if(action==='delete'){if(before<=1)return;frame=record.doc.deleteFrame(frame);}
  afterChange(record,true);editorTell(action==='duplicate'?`已複製到第 ${frame+1} 格，新影格可獨立修改。`:`已刪除影格，目前保留 ${record.doc.frames.length} 格。`);timelineCanvases[frame]?.button.scrollIntoView({block:'nearest',inline:'nearest'});
}
function historyAction(action){finishStroke();clearPixelSelection();setPlaying(false);const record=activeDocument();if(!record)return;const beforeCount=record.doc.frames.length,stack=action==='undo'?record.doc.undoStack:record.doc.redoStack,kind=stack[stack.length-1]?.kind,index=record.doc[action]();if(index===null||index===undefined){draw();updateEditorState();return;}frame=index;afterChange(record,record.doc.frames.length!==beforeCount||kind==='reset');editorTell(action==='undo'?'已復原上一個操作。':'已重做上一個操作。');}
function restoreSource(){finishStroke();setPlaying(false);const record=activeDocument();if(!record?.dirty)return;record.doc.selectedIndex=safeFrame(record.doc.frames.length);record.doc.reset(record.originalFrames);if(!compare)frame=Math.min(frame,record.doc.frames.length-1);afterChange(record,true);editorTell(isSide()?'已還原左右向原圖；可按復原取消。':'已還原這組原圖；可按復原取消。');}
function exportFrames(record,mirror){return record.doc.frames.map(pixels=>{if(!mirror)return pixels.slice();const output=new Uint8ClampedArray(FRAME_BYTES);for(let y=0;y<H;y++)for(let x=0;x<W;x++){const source=(y*W+x)*4,destination=(y*W+(W-1-x))*4;output.set(pixels.subarray(source,source+4),destination);}return output;});}
function sameFrames(frames,buffers){return frames.length===buffers.length&&frames.every((pixels,index)=>{const expected=new Uint8ClampedArray(buffers[index]);return pixels.length===expected.length&&pixels.every((value,i)=>value===expected[i]);});}
function exportTell(message,isError=false){$('export-status').textContent=message;$('export-status').classList.toggle('save-error',isError);}
function clearExportFiles(record){for(const file of record.exportFiles||[])URL.revokeObjectURL(file.url);record.exportFiles=[];record.exportVersion=(record.exportVersion||0)+1;}
function addExportFile(record,file,direction){const previous=record.exportFiles.find(item=>item.direction===direction&&item.format===file.format);if(previous)URL.revokeObjectURL(previous.url);record.exportFiles=record.exportFiles.filter(item=>item!==previous);const item={...file,direction,url:URL.createObjectURL(file.blob)};record.exportFiles.push(item);record.exportVersion++;return item;}
function renderExportResults(){
  const record=activeDocument(),signature=`${currentKey()}:${record?.exportVersion||0}`;if(signature===exportResultsSignature)return;exportResultsSignature=signature;const container=$('export-results');container.replaceChildren();
  const files=record?.exportFiles.filter(item=>item.direction===currentDirection())||[];if(!files.length){exportTell('按匯出後，檔案與預覽會顯示在這裡。');return;}
  for(const file of files){
    const card=document.createElement('article');card.className='export-file';const title=document.createElement('strong');title.textContent=file.filename;
    const meta=document.createElement('p');meta.className='subtle';meta.textContent=`${file.format==='png'?file.width*file.frameCount:file.width} × ${file.height} px · ${file.frameCount} 格 · ${(file.blob.size/1024).toFixed(1)} KB`;
    const link=document.createElement('a');link.className='button';link.href=file.url;link.download=file.filename;link.dataset.exportFormat=file.format;link.setAttribute('aria-label',`下載 ${file.format.toUpperCase()} 檔案`);link.textContent=`下載 ${file.format.toUpperCase()}`;link.addEventListener('click',()=>exportTell('已送出瀏覽器下載；也可在下方預覽右鍵另存。'));
    const preview=document.createElement('details');preview.className='export-preview';preview.open=true;const summary=document.createElement('summary');summary.textContent=`${file.format.toUpperCase()} 預覽`;
    const wrap=document.createElement('div');wrap.className='export-image-wrap';const image=document.createElement('img');image.src=file.url;image.alt=`${record.character.name} ${manifest.direction_labels[file.direction]} ${file.format.toUpperCase()} 匯出預覽`;image.className=file.format==='gif'?'gif-preview':'png-preview';image.width=file.format==='png'?file.width*file.frameCount:file.width*4;image.height=file.format==='png'?file.height:file.height*4;wrap.append(image);preview.append(summary,wrap);card.append(title,meta,link,preview);
    if(file.lossy){const warning=document.createElement('p');warning.className='subtle save-error';warning.textContent='GIF 配色超過色數上限，已使用固定色盤；PNG 可保留完整原色。';card.append(warning);}container.append(card);
  }
}
function makeExport(record,direction,format,originalName=false){const asset=record.character.directions[direction],base=asset.filename.replace(/\.png$/i,'');return SpriteExport.createFile({format,frames:exportFrames(record,direction==='right'),width:W,height:H,durationMs:manifest.frame_duration_ms,filename:base+(originalName?'':'_修正版')+'.'+format});}
function exportAnimation(format){
  try{finishStroke();const record=activeDocument();if(!record||exportBusy||prepareBusy)return;exportBusy=true;updateEditorState();exportTell(`正在產生 ${format.toUpperCase()}…`);
    const file=makeExport(record,currentDirection(),format);addExportFile(record,file,currentDirection());renderExportResults();const link=$('export-results').querySelector(`[data-export-format="${format}"]`);link?.click();exportTell(`${format.toUpperCase()} 已產生並送出下載，下方保留預覽與重載連結。`);
  }catch(error){exportTell('匯出失敗，請再試一次；修改仍保留在播放器裡。',true);}finally{exportBusy=false;updateEditorState();}
}
function updateDrivePanel(){
  const link=$('drive-package-download');link.hidden=true;link.removeAttribute('href');link.removeAttribute('download');
  const record=activeDocument(),side=record?.canonical==='left';$('drive-target').textContent=record?`${record.character.name} · ${side?'左向＋右向（同步鏡射）':manifest.direction_labels[record.canonical]} · ${side?'4':'2'} 個原檔`:'';
  const prepared=record?.pendingDrive;$('drive-package').hidden=!prepared||!!record?.driveError;$('drive-status').classList.toggle('save-error',!!prepared?.stale||prepared?.persisted===false);
  if(driveUi)driveUi.render(record);
  if(record?.driveError){$('drive-status').textContent=record.driveError;$('drive-status').classList.add('save-error');return;}
  if(!prepared){$('drive-status').textContent=prepareBusy?'正在準備 PNG、GIF 與離線待覆蓋套件…':'離線備援：可產生含 PNG、GIF bytes 的待覆蓋 JSON 檔。';return;}
  if(!prepared.stale){link.href=prepared.url;link.download=prepared.filename;link.hidden=false;}
  const savedText=prepared.persisted===true?'套件已保存在這個瀏覽器。':prepared.persisted===false?'套件未能自動保存，請先下載保留。':'正在保存待覆蓋套件…';
  $('drive-status').textContent=prepared.stale?'準備後又有修改，舊套件已停用。請重新產生離線套件。':`已產生 ${prepared.fileCount} 個檔案的離線套件（尚未上傳 Drive）。${savedText}`;
}
async function applyRemoteBaseline(record,pngBytes,baselineEntry,opts={}){
  const nextFrames=framesFromImage(await imageFromBytes(pngBytes));
  const stored=Object.assign({},baselineEntry,{frameCount:nextFrames.length,pngBytes:pngBytes.slice().buffer});
  await writeBaseline(stored);
  record.originalFrames=nextFrames;record.baselineSource='drive';record.remoteBaseline=stored;record.baselineHash=stored.pngMd5||record.sourceHash;record.renderCanvases=[];
  if(opts.keepUndoable){record.doc._baselineFrames=nextFrames.map(f=>new Uint8ClampedArray(f));record.doc.reset(nextFrames);afterChange(record,true);return;}
  record.doc=new PixelCore.Document(W,H,nextFrames,{baselineFrames:nextFrames});record.dirty=false;saveDocument(record);
  if(record===activeDocument()){if(!compare)frame=Math.max(0,Math.min(frame,nextFrames.length-1));record.doc.selectedIndex=safeFrame(nextFrames.length);renderTimeline();draw();updatePalette();updateReview();updateEditorState();persistView();}
}
async function prepareDriveOverwrite(){
  let record;try{finishStroke();record=activeDocument();if(!record||exportBusy||prepareBusy)return;prepareBusy=true;record.driveError='';updateEditorState();const directions=record.canonical==='left'?['left','right']:[record.canonical],files=[];
    for(const direction of directions)for(const format of ['png','gif']){const asset=record.character.directions[direction],url=new URL(asset[format+'_url']),match=url.pathname.match(/^\/file\/d\/([A-Za-z0-9_-]+)\//);if(url.hostname!=='drive.google.com'||!match)throw new Error('Drive target missing');const file=makeExport(record,direction,format,true);files.push({...file,direction,driveId:match[1],originalFilename:file.filename,mimeType:file.blob.type});addExportFile(record,file,direction);}
    const bundle=SpriteExport.createDrivePackage({revision:manifest.revision,characterId:record.character.id,characterName:record.character.name,directions,files});if(record.pendingDrive?.url)URL.revokeObjectURL(record.pendingDrive.url);
    const prepared={key:`drive-overwrite-v1:${record.storageKey}`,sourceHash:record.sourceHash,blob:bundle.blob,filename:bundle.filename,fileCount:files.length,frames:record.doc.frames.map(pixels=>pixels.slice().buffer),createdAt:Date.now()};record.pendingDrive={...prepared,url:URL.createObjectURL(bundle.blob),persisted:null,stale:false};updateEditorState();pendingWrites++;
    try{const operation=writeQueue.then(()=>writeDraft(prepared,false));writeQueue=operation.catch(()=>{});await operation;record.pendingDrive.persisted=true;}catch{record.pendingDrive.persisted=false;}finally{pendingWrites--;}
    if(record===activeDocument()){exportTell('已產生離線 PNG、GIF 與待覆蓋 JSON 套件。');updateEditorState();}
  }catch(error){if(record)record.driveError='準備失敗，尚未寫入 Drive；修改仍保留在播放器裡。';exportTell('準備 Drive 覆蓋檔失敗，請再試一次。',true);}finally{prepareBusy=false;updateEditorState();}
}
function navigate(delta){finishStroke();if(compare)characterIndex=(characterIndex+delta+manifest.character_count)%manifest.character_count;else{const index=(characterIndex*4+directionIndex+delta+manifest.animation_count)%manifest.animation_count;characterIndex=Math.floor(index/4);directionIndex=index%4;}frame=0;resetClock();tell('');editorTell('');render();}
function mark(status){finishStroke();if(status==='issue')setPlaying(false);records[currentKey()]={...currentRecord(),status,note:$('note').value.trim(),frame:safeFrame(frameCount())+1,frameCount:frameCount(),frameNeedsReview:false};persistReviews();updateReview();tell(status==='pass'?'已記錄通過。':'已暫停並標記有問題，可在備註描述細節。');}
function issuesText(){const lines=['像素動畫檢查紀錄（目前修正版）'];let number=0;for(const character of manifest.characters)for(const dir of DIRS){const record=records[`${character.id}:${dir}`];if(record?.status==='issue'){number++;const reference=record.frameNeedsReview?`影格已增刪，請重新確認（原記錄第 ${record.frame||1} 格）`:`第 ${record.frame||1} / ${record.frameCount||manifest.frame_count} 格`;lines.push(`\n${number}. ${character.name}｜${manifest.direction_labels[dir]}\n檔案：${character.directions[dir].filename}\n記錄影格：${reference}\n問題：${record.note||'已標記有問題，未填寫備註。'}`);}}if(!number)lines.push('\n目前沒有標記問題。');return lines.join('\n');}
function wire(){
  $('previous').addEventListener('click',()=>navigate(-1));$('next').addEventListener('click',()=>navigate(1));
  $('character').addEventListener('change',()=>{finishStroke();characterIndex=Number($('character').value);frame=0;resetClock();tell('');editorTell('');render();});
  document.querySelectorAll('[data-direction]').forEach(button=>button.addEventListener('click',()=>{finishStroke();directionIndex=DIRS.indexOf(button.dataset.direction);frame=0;resetClock();tell('');editorTell('');render();}));
  $('compare').addEventListener('change',()=>{finishStroke();frame=safeFrame(frameCount());compare=$('compare').checked;render();});
  $('play').addEventListener('click',()=>setPlaying(!playing));$('frame-previous').addEventListener('click',()=>{setPlaying(false);setFrame(frame-1);});$('frame-next').addEventListener('click',()=>{setPlaying(false);setFrame(frame+1);});
  $('zoom').addEventListener('change',()=>{finishStroke();zoom=Number($('zoom').value);fitCanvases();persistView();});$('speed').addEventListener('change',()=>{speed=Number($('speed').value);resetClock();persistView();});$('grid').addEventListener('change',()=>{showGrid=$('grid').checked;draw();});
  document.querySelectorAll('[name=background]').forEach(input=>input.addEventListener('change',()=>$('stage').dataset.background=input.value));
  $('edit-toggle').addEventListener('click',()=>setEditing(!editing));document.querySelectorAll('button[data-tool]').forEach(button=>button.addEventListener('click',()=>selectTool(button.dataset.tool)));
  $('copy-selection').addEventListener('click',copyPixelSelection);$('paste-selection').addEventListener('click',beginPaste);$('clear-selection').addEventListener('click',cancelPixelSelection);
  $('brush-size').addEventListener('change',()=>{finishStroke();brushSize=Number($('brush-size').value);});$('brush-color').addEventListener('input',()=>{finishStroke();setColor($('brush-color').value);});$('color-hex').addEventListener('change',()=>{finishStroke();setColor($('color-hex').value);});
  $('duplicate-frame').addEventListener('click',()=>changeFrames('duplicate'));$('delete-frame').addEventListener('click',()=>changeFrames('delete'));$('undo').addEventListener('click',()=>historyAction('undo'));$('redo').addEventListener('click',()=>historyAction('redo'));$('restore-source').addEventListener('click',restoreSource);
  $('export-png').addEventListener('click',()=>exportAnimation('png'));$('export-gif').addEventListener('click',()=>exportAnimation('gif'));
  $('prepare-drive').addEventListener('click',prepareDriveOverwrite);
  $('mark-pass').addEventListener('click',()=>mark('pass'));$('mark-issue').addEventListener('click',()=>mark('issue'));
  $('mark-clear').addEventListener('click',()=>{delete records[currentKey()];$('note').value='';persistReviews();updateReview();tell('已清除這張動畫的紀錄。');});
  $('note').addEventListener('input',()=>{const note=$('note').value,previous=currentRecord(),keep=previous.status==='issue'&&!previous.frameNeedsReview;if(note.trim())setPlaying(false);records[currentKey()]={...previous,note,status:note.trim()?'issue':previous.status,frame:keep&&previous.frame?previous.frame:safeFrame(frameCount())+1,frameCount:keep&&previous.frameCount?previous.frameCount:frameCount(),frameNeedsReview:false};persistReviews();updateReview();});
  $('add-frame').addEventListener('click',()=>{setPlaying(false);const note=$('note');note.value+=(note.value?'\n':'')+`第 ${safeFrame(frameCount())+1} 格：`;note.dispatchEvent(new Event('input'));note.focus();note.setSelectionRange(note.value.length,note.value.length);});
  $('next-unreviewed').addEventListener('click',()=>{finishStroke();const start=characterIndex*4+directionIndex;for(let offset=1;offset<=manifest.animation_count;offset++){const index=(start+offset)%manifest.animation_count,character=manifest.characters[Math.floor(index/4)],dir=DIRS[index%4];if(!records[`${character.id}:${dir}`]?.status){characterIndex=Math.floor(index/4);directionIndex=index%4;frame=0;resetClock();tell('');editorTell('');render();return;}}tell(`${manifest.animation_count} 組動畫都已完成標記。`);});
  $('copy-issues').addEventListener('click',async()=>{const text=issuesText();try{await navigator.clipboard.writeText(text);tell('問題清單已複製，可以貼回對話。');$('copy-fallback').hidden=true;}catch{$('issues-text').value=text;$('copy-fallback').hidden=false;$('copy-fallback').open=true;$('issues-text').focus();$('issues-text').select();tell('請複製下方選取的文字，再貼回對話。');}});
  document.addEventListener('keydown',event=>{
    if(event.isComposing||event.target.closest('input,select,textarea,[contenteditable=true]'))return;const key=event.key.toLowerCase();
    if(editing&&(event.ctrlKey||event.metaKey)&&(key==='z'||key==='y')){event.preventDefault();historyAction(key==='y'||event.shiftKey?'redo':'undo');return;}
    if(event.ctrlKey||event.metaKey||event.altKey)return;
    const nextTool={KeyB:'brush',KeyE:'eraser',KeyI:'picker',KeyV:'selection'}[event.code]||{b:'brush',e:'eraser',i:'picker',v:'selection'}[key];if(nextTool&&activeDocument()){event.preventDefault();selectTool(nextTool);return;}
    if(event.key==='Escape'&&(selectionDrag||currentPixelSelection()||tool==='paste')){event.preventDefault();cancelPixelSelection();return;}
    if(event.code==='Space'){if(event.target.closest('button,[role=button],summary'))return;event.preventDefault();setPlaying(!playing);}else if(event.key==='ArrowLeft'){event.preventDefault();navigate(-1);}else if(event.key==='ArrowRight'){event.preventDefault();navigate(1);}else if(event.key===','||event.key==='.'){event.preventDefault();setPlaying(false);setFrame(frame+(event.key===','?-1:1));}
  });
  new ResizeObserver(fitCanvases).observe($('stage'));document.addEventListener('visibilitychange',()=>{if(document.hidden){finishStroke();clearPixelSelection();draw();updateEditorState();}resetClock();});window.addEventListener('pagehide',()=>{finishStroke();clearPixelSelection();persistView();});
  window.addEventListener('beforeunload',event=>{finishStroke();persistView();if(pendingWrites>0||[...documents.values()].some(record=>record.saveState==='failed')){event.preventDefault();event.returnValue='';}});
}
function tick(time){if(!previousTime)previousTime=time;if(playing&&!document.hidden){elapsed+=Math.min(time-previousTime,1000);const duration=manifest.frame_duration_ms/speed;if(elapsed>=duration){const steps=Math.floor(elapsed/duration);frame=compare?frame+steps:(frame+steps)%frameCount();elapsed%=duration;draw();}}previousTime=time;requestAnimationFrame(tick);}
async function init(){
  try{
    const response=await fetch('./assets/manifest.json',{cache:'no-store'});if(!response.ok)throw new Error('manifest');manifest=await response.json();draftDb=await openDraftDb();
    try{const cfgRes=await fetch('./config/drive-config.json',{cache:'no-store'});if(cfgRes.ok)driveConfig=await cfgRes.json();}catch{}
    if(window.DriveAuth&&window.DriveSync&&window.DriveUI){
      driveAuth=window.DriveAuth.create({config:driveConfig});
      driveUi=window.DriveUI.mount({
        auth:driveAuth,sync:window.DriveSync,client:window.DriveClient,
        getContext:()=>({record:activeDocument(),manifest,clientOptions:{apiBase:driveConfig.driveApiBase,uploadBase:driveConfig.driveUploadBase,timeoutMs:driveConfig.requestTimeoutMs},isSameAsBaseline:async pngBytes=>{const rec=activeDocument();if(!rec)return false;try{const f=framesFromImage(await imageFromBytes(pngBytes));return sameFrames(rec.originalFrames,f.map(a=>a.buffer));}catch{return false;}}}),
        makeExport,readBaseline,writeBaseline,finishStroke,
        onBusyChange:next=>{driveBusy=next;updateEditorState();},
        onExportPreview:(rec,file,dir)=>{addExportFile(rec,file,dir);if(rec===activeDocument())renderExportResults();},
        onBaselineSaved:async(rec,baseline)=>{await applyRemoteBaseline(rec,new Uint8Array(baseline.pngBytes),baseline,{keepUndoable:false});},
        onRemoteApplied:async(rec,bytes,baseline,opts)=>{await applyRemoteBaseline(rec,bytes,baseline,opts);}
      });
    }
    for(let index=0;index<manifest.characters.length;index++){const option=document.createElement('option');option.value=index;option.textContent=`${String(index+1).padStart(2,'0')}　${manifest.characters[index].name}`;$('character').append(option);}
    if(savedView){const index=manifest.characters.findIndex(character=>character.id===savedView.character);if(index>=0)characterIndex=index;if(DIRS.includes(savedView.direction))directionIndex=DIRS.indexOf(savedView.direction);if(Number.isInteger(savedView.frame)&&savedView.frame>=0)frame=savedView.frame;if([2,4,6,8,12].includes(savedView.zoom))zoom=savedView.zoom;if([.25,.5,1,2].includes(savedView.speed))speed=savedView.speed;}
    $('zoom').value=String(zoom);$('speed').value=String(speed);$('folder-link').href=manifest.drive_folder_url;$('loading').hidden=true;$('app-content').hidden=false;if(!storageAvailable)$('storage-note').textContent='這個瀏覽器無法儲存紀錄。離開前請複製問題清單。';wire();await render();requestAnimationFrame(tick);
  }catch(error){$('loading').hidden=false;$('loading').textContent='播放器載入失敗，請重新整理頁面再試。';}
}
init();
