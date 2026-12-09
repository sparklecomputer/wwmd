import { useEffect, useState } from "react";
import { CallPage } from "./CallPage.tsx";
import { Landing } from "./Landing.tsx";
import { Footer, Header } from "./chrome.tsx";

export function navigate(path: string) {
  window.history.pushState(null, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
  window.scrollTo(0, 0);
}

export function App() {
  const [path, setPath] = useState(window.location.pathname);

  useEffect(() => {
    const onPop = () => setPath(window.location.pathname);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const call = path.match(/^\/c\/(cnv_[A-Za-z0-9]+)\/?$/);

  return (
    <div className="page">
      <Header />
      <main>{call ? <CallPage key={call[1]} id={call[1]!} /> : <Landing />}</main>
      <Footer />
    </div>
  );
}
