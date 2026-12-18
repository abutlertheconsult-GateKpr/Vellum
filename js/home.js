// The Vellum home page: choose what you want to do.
App.home = { show() { $('home').hidden = false; }, hide() { $('home').hidden = true; } };
$('homeEdit').onclick = () => $('editDlg').showModal();
$('editCancel').onclick = () => $('editDlg').close();
$('editOpenFile').onclick = () => {
  $('editDlg').close();
  App.home.hide();
  $('file').click();
};
$('editNewBlank').onclick = () => {
  $('editDlg').close();
  App.home.hide();
  App.newBlank();
};
$('homeSign').onclick = () => { App.home.hide(); App.cloud.openDashboard(); };
$('homeTop').onclick = () => App.home.show();
$('homeBtn').onclick = () => { $('menu').hidden = true; App.home.show(); };
$('spBack').onclick = () => { $('sendPanel').hidden = true; document.body.classList.remove('noscroll'); App.home.show(); };
$('spClose').onclick = () => $('spBack').click();
