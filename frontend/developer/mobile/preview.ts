export {};
const phone = document.querySelector<HTMLIFrameElement>("#phone")!;
const device = document.querySelector<HTMLSelectElement>("#device")!;
const status = document.querySelector<HTMLOutputElement>("#status")!;
let rotated = false;
function resize() {
  const dimensions = device.value.split(",").map(Number);
  const [width, height] = rotated ? dimensions.reverse() : dimensions;
  phone.style.width = `${width}px`;
  phone.style.height = `${height}px`;
}
device.onchange = resize;
document.querySelector<HTMLButtonElement>("#rotate")!.onclick = () => {
  rotated = !rotated;
  resize();
};
document.querySelector<HTMLButtonElement>("#reload")!.onclick = () => phone.contentWindow?.location.reload();
setInterval(() => {
  try {
    const content = phone.contentDocument;
    if (!(phone.contentWindow as Window & {prombeeReady?: boolean})?.prombeeReady) {
      status.textContent = content?.querySelector("#status")?.textContent || "正在加载…";
      return;
    }
    const overflow = content!.documentElement.scrollWidth > content!.documentElement.clientWidth;
    status.textContent = overflow ? "检测到横向溢出" : "已就绪 · 无横向溢出";
    status.toggleAttribute("data-error", overflow);
  } catch { status.textContent = "预览连接中断"; }
}, 1000);
resize();
