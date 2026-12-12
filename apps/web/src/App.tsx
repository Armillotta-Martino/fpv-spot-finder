import { useEffect, useRef } from 'react';
import * as maplibregl from "maplibre-gl";
import 'maplibre-gl/dist/maplibre-gl.css';

export function App() {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const map = new maplibregl.Map({
      container: el.current!,
      style: { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#ccc' } }] },
      center: [98.33, 7.85],
      zoom: 12,
    });
    map.on('load', () => document.body.setAttribute('data-map', 'ready'));
    map.on('error', (e) => document.body.setAttribute('data-map-error', String(e.error)));
    return () => map.remove();
  }, []);
  return <div ref={el} style={{ position: 'fixed', inset: 0 }} />;
}
