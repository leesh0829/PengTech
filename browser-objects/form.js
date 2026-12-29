const name = document.getElementById('name');
const url = document.getElementById('url');
window.browserForm.onInitial(data => {
  document.getElementById('title').textContent = data.title;
  name.value = data.name; url.value = data.url;
  (data.url ? url : name).focus();
});
window.browserForm.onError(message => { document.getElementById('error').textContent = message; });
document.getElementById('form').addEventListener('submit', event => {
  event.preventDefault(); window.browserForm.submit({ name: name.value, url: url.value });
});
document.getElementById('cancel').addEventListener('click', () => window.browserForm.cancel());
document.addEventListener('keydown', event => { if (event.key === 'Escape') window.browserForm.cancel(); });
window.browserForm.ready();
