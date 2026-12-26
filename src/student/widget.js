// One line on the institute's website adds the chat:  <script src="https://chat.example.in/widget.js" async></script>
(() => {
  const button = document.createElement('button');
  button.textContent = 'Ask admissions';
  button.setAttribute('aria-expanded', 'false');
  button.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:2147483000;height:48px;padding:0 20px;border:0;border-radius:24px;background:#2b44c7;color:#fff;font:600 16px system-ui;cursor:pointer';
  const frame = document.createElement('iframe');
  frame.title = 'Admissions chat';
  frame.hidden = true;
  frame.style.cssText = 'position:fixed;right:20px;bottom:80px;z-index:2147483000;width:min(380px,calc(100vw - 40px));height:min(600px,calc(100vh - 110px));border:1px solid #ddd;border-radius:14px;background:#fff';
  button.onclick = () => {
    if (!frame.src) frame.src = '__GATEWAY__/chat';
    frame.hidden = !frame.hidden;
    button.setAttribute('aria-expanded', String(!frame.hidden));
  };
  document.body.append(frame, button);
})();
