"""Offline iOS WebKit shell. Bundled Python serves the same mobile business API."""
from pathlib import Path
import toga
from .host import IOSHost
from .native import IOSNative


class PrombeeIOS(toga.App):
    def startup(self):
        self.on_exit=self.finish
        self.main_window=toga.MainWindow(title='Prombee',on_lose_focus=self.pause)
        data=self.paths.data/'data';data.mkdir(parents=True,exist_ok=True)
        self.native=IOSNative(self,data)
        # Briefcase stages frontend and resources inside the prombee_mobile package.
        import prombee_mobile
        root=Path(prombee_mobile.__file__).parent
        self.host=IOSHost(root,data,self.native)
        self.web=toga.WebView(url=self.host.url(),on_navigation_starting=self.navigation,flex=1)
        self.main_window.content=self.web
        self.main_window.show()

    async def pause(self,window,**kwargs):
        await self.web.evaluate_javascript("window.dispatchEvent(new Event('prombee-autosave'))")

    def navigation(self,widget,url,**kwargs):
        return url.startswith(self.host.url().split('/?')[0]+'/')

    def finish(self,app,**kwargs):
        self.host.close()
        return True


def main():return PrombeeIOS('Prombee','io.prombee.prombee-mobile')
