import { motion, useMotionValue, useTransform } from 'framer-motion';
import { useState, useEffect } from 'react';
import { Sparkles, Cpu, Layers, ShieldCheck, HelpCircle, Terminal, Play } from 'lucide-react';

function MouseTiltCard({ children, className }) {
  const x = useMotionValue(200);
  const y = useMotionValue(200);

  const rotateX = useTransform(y, [0, 400], [10, -10]);
  const rotateY = useTransform(x, [0, 400], [-10, 10]);

  function handleMouse(event) {
    const rect = event.currentTarget.getBoundingClientRect();
    x.set(event.clientX - rect.left);
    y.set(event.clientY - rect.top);
  }

  function handleMouseLeave() {
    x.set(200);
    y.set(200);
  }

  return (
    <motion.div
      onMouseMove={handleMouse}
      onMouseLeave={handleMouseLeave}
      style={{ rotateX, rotateY, transformStyle: "preserve-3d" }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export default function LandingPage({ onLaunch }) {
  const [terminalLogs, setTerminalLogs] = useState([]);
  const [activeTab, setActiveTab] = useState('features');

  useEffect(() => {
    const logs = [
      'Initializing BurgerPrintsAgent Core...',
      'Connecting to MongoDB Atlas Cloud...',
      'Checking API key propagation...',
      'Hydrating in-memory database cache...',
      'Synchronizing 579 catalog items...',
      'Mapping shipping rates (US, EU, WW)...',
      'System status: ONLINE (Latency 14ms)',
      'Agent ready to execute tasks.'
    ];

    let current = 0;
    const interval = setInterval(() => {
      if (current < logs.length) {
        setTerminalLogs(prev => [...prev, logs[current]]);
        current++;
      } else {
        clearInterval(interval);
      }
    }, 800);

    return () => clearInterval(interval);
  }, []);

  return (
    <div className="relative min-h-screen w-screen overflow-x-hidden bg-black text-gray-100 font-sans selection:bg-blue-600 selection:text-white flex flex-col justify-between">
      {/* ─── Futuristic Glowing Background ─── */}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_80%_80%_at_50%_-20%,rgba(29,78,216,0.18),rgba(0,0,0,0))]" />
      <div className="absolute top-1/4 left-1/4 w-96 h-96 bg-blue-600/10 rounded-full blur-[120px] pointer-events-none animate-pulse" style={{ animationDuration: '8s' }} />
      <div className="absolute bottom-1/4 right-1/4 w-96 h-96 bg-indigo-600/10 rounded-full blur-[120px] pointer-events-none animate-pulse" style={{ animationDuration: '10s' }} />

      {/* Grid Pattern */}
      <div className="absolute inset-0 bg-[linear-gradient(to_right,rgba(255,255,255,0.02)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.02)_1px,transparent_1px)] bg-[size:24px_24px] [mask-image:radial-gradient(ellipse_60%_50%_at_50%_40%,#000_60%,transparent_100%)] pointer-events-none" />

      {/* ─── Header ─── */}
      <header className="relative z-10 max-w-7xl mx-auto w-full px-6 py-6 flex items-center justify-between border-b border-white/[0.06] backdrop-blur-md bg-black/30">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-tr from-blue-600 to-indigo-500 flex items-center justify-center shadow-lg shadow-blue-500/20">
            <Sparkles className="w-4 h-4 text-white" />
          </div>
          <span className="font-mono text-sm tracking-wider font-bold bg-clip-text text-transparent bg-gradient-to-r from-white to-gray-400">
            BGP_AGENT_v2.0
          </span>
        </div>
        <button
          onClick={onLaunch}
          className="relative group overflow-hidden rounded-lg px-4 py-2 border border-blue-500/30 bg-blue-950/20 text-blue-400 text-xs font-mono tracking-widest hover:border-blue-400 transition duration-300"
        >
          <span className="relative z-10 flex items-center gap-2">
            RUN_CORE.EXE <Play className="w-3.5 h-3.5 fill-current" />
          </span>
          <div className="absolute inset-0 bg-blue-500/10 translate-y-full group-hover:translate-y-0 transition-transform duration-300" />
        </button>
      </header>

      {/* ─── Hero Section ─── */}
      <main className="relative z-10 max-w-7xl mx-auto w-full px-6 py-12 lg:py-20 flex-grow grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
        {/* Left Column: Text & CTA */}
        <div className="lg:col-span-7 flex flex-col items-start text-left space-y-6">
          <div className="inline-flex items-center gap-2 rounded-full px-3.5 py-1 border border-blue-500/25 bg-blue-950/30 text-blue-400 text-xs font-mono tracking-wider">
            <Cpu className="w-3.5 h-3.5 animate-spin" style={{ animationDuration: '4s' }} /> 
            AI-POWERED FULFILLMENT ASSISTANT
          </div>

          <h1 className="text-4xl sm:text-6xl font-extrabold tracking-tight leading-[1.1] text-white">
            Supercharge Your <br className="hidden sm:inline" />
            <span className="bg-clip-text text-transparent bg-gradient-to-r from-blue-400 via-indigo-200 to-white">
              BurgerPrints Business
            </span>
          </h1>

          <p className="text-gray-400 text-base sm:text-lg max-w-xl leading-relaxed">
            An agentic AI companion built for high-scale POD sellers. Query catalogs, compare production xưởngs, optimize shipping costs, and build target margins using natural language.
          </p>

          {/* Action Buttons */}
          <div className="flex flex-wrap gap-4 w-full sm:w-auto pt-2">
            <button
              onClick={onLaunch}
              className="relative overflow-hidden rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-semibold text-sm px-8 py-4 transition-all duration-300 shadow-lg shadow-blue-500/25 hover:shadow-blue-500/40 flex items-center gap-3 w-full sm:w-auto justify-center group"
            >
              <span>Launch AI Agent</span>
              <Play className="w-4 h-4 fill-current group-hover:translate-x-0.5 transition-transform" />
            </button>
            <a
              href="#learn-more"
              className="rounded-xl border border-white/[0.08] bg-white/[0.02] hover:bg-white/[0.06] text-gray-300 hover:text-white font-semibold text-sm px-8 py-4 transition duration-300 w-full sm:w-auto text-center"
            >
              System Specs
            </a>
          </div>

          {/* Real-time Terminal Log (Pixel Vibe) */}
          <div className="w-full max-w-xl rounded-xl border border-white/[0.06] bg-black/60 backdrop-blur-md p-4 font-mono text-xs text-blue-400/90 shadow-2xl relative overflow-hidden">
            <div className="absolute top-0 left-0 w-full h-[2px] bg-gradient-to-r from-transparent via-blue-500/40 to-transparent" />
            <div className="flex items-center justify-between pb-2 mb-2 border-b border-white/[0.06]">
              <div className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-red-500/40" />
                <span className="w-2.5 h-2.5 rounded-full bg-yellow-500/40" />
                <span className="w-2.5 h-2.5 rounded-full bg-green-500/40" />
                <span className="text-[10px] text-gray-500 ml-2">TERMINAL LOGS</span>
              </div>
              <Terminal className="w-3.5 h-3.5 text-gray-500" />
            </div>
            <div className="space-y-1 h-32 overflow-y-auto scrollbar-thin select-none">
              {terminalLogs.map((log, index) => (
                <div key={index} className="flex gap-2">
                  <span className="text-gray-600">&gt;</span>
                  <span className={index === terminalLogs.length - 1 ? "text-blue-300 border-r-2 border-blue-400 animate-pulse" : ""}>
                    {log}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right Column: 3D Realistic Orb Display */}
        <div className="lg:col-span-5 flex items-center justify-center relative">
          <div className="absolute w-[450px] h-[450px] rounded-full bg-blue-600/5 blur-[80px] pointer-events-none" />
          
          <MouseTiltCard className="relative w-full max-w-[360px] aspect-square rounded-3xl p-0.5 bg-gradient-to-b from-blue-500/20 to-transparent shadow-2xl overflow-hidden backdrop-blur-xl border border-white/[0.08] flex items-center justify-center group cursor-grab active:cursor-grabbing">
            {/* Liquid Glass Overlay Effect */}
            <div className="absolute inset-0 bg-gradient-to-tr from-white/[0.02] via-transparent to-white/[0.05] pointer-events-none" />
            
            {/* 3D Generated Asset */}
            <img 
              src="./agent_orb.png" 
              alt="BurgerPrints Agent Core" 
              className="w-11/12 h-11/12 object-contain select-none pointer-events-none transition-transform duration-700 group-hover:scale-105" 
            />

            {/* Glowing Corner Accents */}
            <div className="absolute top-4 left-4 font-mono text-[9px] text-blue-500/60 select-none">SYS_INIT_OK</div>
            <div className="absolute bottom-4 right-4 font-mono text-[9px] text-blue-500/60 select-none">CORE_GRID_V2</div>
          </MouseTiltCard>

          {/* Floating Orbit Widgets */}
          <div className="absolute -top-4 -right-4 bg-black/80 backdrop-blur-md border border-white/[0.08] rounded-xl p-3 shadow-xl flex items-center gap-3 animate-bounce" style={{ animationDuration: '4s' }}>
            <div className="w-7 h-7 rounded-lg bg-emerald-950/40 border border-emerald-500/20 flex items-center justify-center">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="flex flex-col">
              <span className="text-[10px] text-gray-500 font-mono">DB STATUS</span>
              <span className="text-xs font-bold text-emerald-400">SYNCED (ATLAS)</span>
            </div>
          </div>
        </div>
      </main>

      {/* ─── Features grid (Scroll target) ─── */}
      <section id="learn-more" className="relative z-10 max-w-7xl mx-auto w-full px-6 py-12 border-t border-white/[0.06] bg-black/40">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
          <div className="p-6 rounded-2xl border border-white/[0.04] bg-white/[0.01] hover:bg-white/[0.03] hover:border-white/[0.08] transition duration-300 flex flex-col space-y-3">
            <div className="w-10 h-10 rounded-xl bg-blue-950/40 border border-blue-500/20 flex items-center justify-center">
              <Cpu className="w-5 h-5 text-blue-400" />
            </div>
            <h3 className="text-lg font-bold text-white">Intelligent AI Chat</h3>
            <p className="text-sm text-gray-400 leading-relaxed">
              Handles multi-turn catalog lookups, filters by region or category, and formats results with beautiful colors and markdown tables dynamically.
            </p>
          </div>

          <div className="p-6 rounded-2xl border border-white/[0.04] bg-white/[0.01] hover:bg-white/[0.03] hover:border-white/[0.08] transition duration-300 flex flex-col space-y-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-950/40 border border-indigo-500/20 flex items-center justify-center">
              <Layers className="w-5 h-5 text-indigo-400" />
            </div>
            <h3 className="text-lg font-bold text-white">Factory & Shipping Comparison</h3>
            <p className="text-sm text-gray-400 leading-relaxed">
              Compares base production prices and shipping options between manufacturers like Rocky or Matterhorn to ensure the cheapest fulfillment.
            </p>
          </div>

          <div className="p-6 rounded-2xl border border-white/[0.04] bg-white/[0.01] hover:bg-white/[0.03] hover:border-white/[0.08] transition duration-300 flex flex-col space-y-3">
            <div className="w-10 h-10 rounded-xl bg-purple-950/40 border border-purple-500/20 flex items-center justify-center">
              <HelpCircle className="w-5 h-5 text-purple-400" />
            </div>
            <h3 className="text-lg font-bold text-white">Target Margin Optimization</h3>
            <p className="text-sm text-gray-400 leading-relaxed">
              Computes margins based on sell prices, base costs, and shipping rates on the fly to help you maintain high profitability.
            </p>
          </div>
        </div>
      </section>

      {/* ─── Footer ─── */}
      <footer className="relative z-10 max-w-7xl mx-auto w-full px-6 py-6 border-t border-white/[0.06] text-center text-xs text-gray-600 font-mono flex flex-col sm:flex-row items-center justify-between gap-4">
        <span>© 2026 BurgerPrintsAgent System. All rights reserved.</span>
        <div className="flex gap-4">
          <a href="#" className="hover:text-gray-400 transition">API_v2.0</a>
          <a href="#" className="hover:text-gray-400 transition">SECURE_SSL</a>
          <a href="#" className="hover:text-gray-400 transition">CLOUD_RUN</a>
        </div>
      </footer>
    </div>
  );
}
