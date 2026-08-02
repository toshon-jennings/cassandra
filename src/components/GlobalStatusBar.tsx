'use client';

import { useState, useEffect } from 'react';
import { motion } from 'framer-motion';

interface Earthquake { id: string; magnitude: number; place: string; time: number; depth: number; }

export default function GlobalStatusBar() {
  const [quakes, setQuakes] = useState<Earthquake[]>([]);
  const [hoveredQuake, setHoveredQuake] = useState<Earthquake | null>(null);

  useEffect(() => {
    const fetchData = async () => {
      try {
        const res = await fetch('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson');
        if (!res.ok) return;
        const data = await res.json();
        const majorQuakes = (data.features || [])
          .map((f: any) => ({
            id: f.id,
            lat: f.geometry?.coordinates?.[1] || 0,
            lng: f.geometry?.coordinates?.[0] || 0,
            depth: f.geometry?.coordinates?.[2] || 0,
            magnitude: f.properties?.mag,
            place: f.properties?.place,
            time: f.properties?.time,
            url: f.properties?.url,
            tsunami: f.properties?.tsunami,
            type: f.properties?.type,
            felt: f.properties?.felt,
            alert: f.properties?.alert,
          }))
          .filter((q: Earthquake) => q.magnitude >= 4.0)
          .sort((a: Earthquake, b: Earthquake) => b.time - a.time)
          .slice(0, 5);
        setQuakes(majorQuakes);
      } catch (e) { console.warn('[OSIRIS] Suppressed error:', e instanceof Error ? e.message : e); }
    };
    fetchData();
    const iv = setInterval(fetchData, 60000);
    return () => clearInterval(iv);
  }, []);

  if (quakes.length === 0) return null;

  const quakeContent = quakes.length > 0 ? (
    <>
      <span className="text-[var(--border-primary)] mx-1">|</span>
      {quakes.map(quake => (
        <span 
          key={quake.id} 
          className="inline-flex items-center gap-1 mx-2 cursor-help pointer-events-auto"
          onMouseEnter={() => setHoveredQuake(quake)}
          onMouseLeave={() => setHoveredQuake(null)}
        >
          <span className="text-[#FF9500] text-[10px]">🌋</span>
          <span className="text-[#FF9500] font-bold tracking-wider">M{quake.magnitude.toFixed(1)}</span>
          <span className="max-w-[150px] truncate text-[var(--text-secondary)]">{quake.place}</span>
        </span>
      ))}
    </>
  ) : null;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ delay: 4, duration: 0.8 }}
      className="hidden md:block absolute bottom-0 left-0 right-0 z-[198] pointer-events-none"
    >
      <div className="relative flex h-7 items-center overflow-hidden border-t border-[var(--cyan-primary)]/60 bg-black/95 font-mono text-[11px] font-medium tracking-wide backdrop-blur-md" style={{ boxShadow: '0 -4px 20px rgba(0, 229, 255, 0.1)' }}>
        {/* Animated glitch line overlay */}
        <div className="absolute top-0 left-0 right-0 h-[1px] bg-gradient-to-r from-transparent via-[var(--cyan-primary)] to-transparent opacity-50" style={{ animation: 'hud-scanline 3s linear infinite' }} />
        
        {/* Static label */}
        <div className="flex-shrink-0 px-3 h-full flex items-center gap-1 border-r border-[var(--cyan-primary)]/30 bg-black pointer-events-auto relative z-10 shadow-[4px_0_10px_rgba(0,0,0,0.5)]">
          <span className="text-[var(--cyan-primary)] font-bold">LIVE</span>
        </div>

        {/* CSS-animated ticker */}
        <div className="flex-1 overflow-hidden relative" style={{ maskImage: 'linear-gradient(to right, transparent, black 5%, black 95%, transparent)' }}>
          <div className="flex items-center animate-ticker whitespace-nowrap">
            {quakeContent}
            {quakeContent}
            {quakeContent}
            {quakeContent}
          </div>
        </div>
      </div>

      {/* Hover tooltips */}
      {hoveredQuake && (
        <div className="absolute bottom-[28px] left-1/2 -translate-x-1/2 z-[300] pointer-events-none">
          <div className="glass-panel px-4 py-3 text-[10px] font-mono whitespace-nowrap" style={{ borderColor: '#FF950040' }}>
            <div className="flex items-center gap-2 mb-2">
              <span className="text-[12px] text-[#FF9500]">🌋</span>
              <span className="font-bold text-[#FF9500]">Magnitude {hoveredQuake.magnitude.toFixed(1)}</span>
              <span className="text-[var(--text-muted)] text-[9px] bg-black/40 px-1.5 py-0.5 rounded">USGS</span>
            </div>
            <div className="text-[11px] text-[var(--text-primary)] font-bold mb-2">
              {hoveredQuake.place}
            </div>
            <div className="flex flex-col gap-1 text-[9px]">
              <div className="text-[var(--text-secondary)]"><span className="opacity-50">Depth:</span> {hoveredQuake.depth} km</div>
              <div className="text-[var(--text-secondary)] mt-1"><span className="opacity-50">Time:</span> {new Date(hoveredQuake.time).toLocaleString()}</div>
            </div>
          </div>
        </div>
      )}
    </motion.div>
  );
}
