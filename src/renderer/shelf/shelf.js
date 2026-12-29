const $=id=>document.getElementById(id);
const selected=new Set();
let items=[],busy=false;
function update(){
  $('selected').textContent='已选 '+selected.size+' 项';
  $('all').checked=items.length>0&&selected.size===items.length;
  $('all').indeterminate=selected.size>0&&selected.size<items.length;
  for(const id of ['drag','move','copy','remove'])$(id).disabled=busy||!selected.size;
  $('all').disabled=$('add').disabled=busy;
}
function drag(e,id){
  e.preventDefault();
  if(busy)return;
  const ids=id&&!selected.has(id)?[id]:[...selected];
  if(ids.length)shelf.send('drag',ids);
}
function render(){
  const scroll=$('list').scrollTop;
  $('list').replaceChildren();
  for(const row of items){
    const label=document.createElement('label'),check=document.createElement('input');
    check.type='checkbox';check.checked=selected.has(row.id);check.disabled=busy;
    check.onchange=()=>{if(check.checked)selected.add(row.id);else selected.delete(row.id);update();};
    const detail=document.createElement('div'),name=document.createElement('b'),dir=document.createElement('small');
    name.textContent=row.name;dir.textContent=row.dir;label.title=row.dir+' / '+row.name;
    detail.append(name,dir);label.append(check,detail);label.draggable=true;
    label.ondragstart=e=>drag(e,row.id);
    $('list').append(label);
  }
  $('list').scrollTop=scroll;update();
}
shelf.onState(state=>{
  const old=new Set(items.map(i=>i.id));
  items=state.items;busy=state.busy;
  for(const id of selected)if(!items.some(i=>i.id===id))selected.delete(id);
  for(const row of items)if(!old.has(row.id))selected.add(row.id);
  $('count').textContent=items.length;
  $('status').textContent=state.message||'拖至文件夹，按住 Ctrl 复制，Shift 移动';
  render();
});
$('all').onchange=()=>{selected.clear();if($('all').checked)items.forEach(i=>selected.add(i.id));render();};
$('drag').ondragstart=e=>drag(e);
for(const cmd of ['hide','remove','add','move','copy'])$(cmd).onclick=()=>shelf.send(cmd,[...selected]);
window.onkeydown=e=>{if(e.key==='Escape')shelf.send('hide');};
window.ondragover=e=>{e.preventDefault();e.dataTransfer.dropEffect='copy';document.body.classList.add('over');};
window.ondragleave=e=>{if(!e.relatedTarget)document.body.classList.remove('over');};
window.ondrop=e=>{
  e.preventDefault();document.body.classList.remove('over');
  shelf.drop(Array.from(e.dataTransfer.files),e.dataTransfer.getData('application/x-glassdesk-item')||e.dataTransfer.getData('text/plain'));
};
shelf.send('ready');
