import { boot } from './shell.js';
boot().catch(e => {
  console.error(e);
  document.getElementById('view').innerHTML =
    `<div class="card card-pad" style="margin:40px auto;max-width:520px">
      <div class="banner crit"><div><b>启动失败</b><br>${String(e.message || e)}</div></div>
    </div>`;
});
