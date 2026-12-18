// The Vellum home page: choose what you want to do.
App.home = { show() { $('home').hidden = false; }, hide() { $('home').hidden = true; } };
$('homeEdit').onclick = async () => {
  $('homeEdit').disabled = true;
  try {
    await App.lastDocPromise;
    if (App.hasUnsavedWork) {
      $('resumeDocName').textContent = App.name;
      $('resumeDlg').showModal();
    } else $('editDlg').showModal();
  } finally { $('homeEdit').disabled = false; }
};
$('editCancel').onclick = () => $('editDlg').close();
$('resumeCancel').onclick = () => $('resumeDlg').close();
$('resumeContinue').onclick = () => { $('resumeDlg').close(); App.home.hide(); };
$('resumeNew').onclick = () => { $('resumeDlg').close(); $('editDlg').showModal(); };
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
