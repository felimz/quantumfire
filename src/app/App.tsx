import React, { useRef, useState } from "react";
import { ArrowUpRight, Menu, RotateCcw, Sprout } from "lucide-react";
import Sidebar from "../components/layout/Sidebar";
import MainContent from "../components/layout/MainContent";
import ThemeToggle from "../components/ui/ThemeToggle";
import { useShallow } from "zustand/react/shallow";
import { useSimulationStore } from "../store/useSimulationStore";
import { INTERACTIVE_SIMULATION_COUNTS } from "../plan/defaults";

const App: React.FC = () => {
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const menuRef = useRef<HTMLButtonElement>(null);
  const mainRef = useRef<HTMLDivElement>(null);
  const { isSimulating, status, numSimulations, isDemoMode, toggleDemoMode, resetDefaults, setNumSimulations } =
    useSimulationStore(useShallow(state => ({
      isSimulating:state.isSimulating, status:state.status, numSimulations:state.numSimulations,
      isDemoMode:state.isDemoMode, toggleDemoMode:state.toggleDemoMode,
      resetDefaults:state.resetDefaults, setNumSimulations:state.setNumSimulations,
    })));
  React.useEffect(() => {
    if(mainRef.current) mainRef.current.inert=isMobileMenuOpen;
  },[isMobileMenuOpen]);
  return (
    <div className="app-shell">
      <a href="#outlook" className="skip-link">Skip to your outlook</a>
      <header className="app-header print-hidden">
        <a href="#outlook" className="wordmark" aria-label="QuantumFire retirement planner">
          <span className="brand-symbol"><Sprout size={23} strokeWidth={1.7} aria-hidden="true" /></span>
          <span>Quantum<span className="wordmark-fire">Fire</span><span className="brand-dot">.</span></span>
        </a>
        <div className="header-actions">
          <ThemeToggle/>
          <button onClick={resetDefaults} className="quiet-button reset-button" title="Reset to Baseline Defaults"><RotateCcw size={15} aria-hidden="true"/><span>Reset</span></button>
          <button onClick={toggleDemoMode} aria-pressed={isDemoMode} className="quiet-button demo-button" title={isDemoMode?"Exit Demo Mode":"Load 'Average American' Default Parameters"}>
            {isDemoMode?"Exit Demo":"Demo"}<ArrowUpRight size={15} aria-hidden="true"/>
          </button>
          <label className="simulation-select"><span>Market paths</span>
            <select aria-label="Number of Monte Carlo simulations" value={numSimulations} onChange={e=>setNumSimulations(Number(e.target.value))}>
              {INTERACTIVE_SIMULATION_COUNTS.map(count=><option key={count} value={count}>{count.toLocaleString()}{count===5000?" · Preview":count===40000?" · Detailed":""}</option>)}
            </select>
          </label>
          <span className={`header-status ${isSimulating?"is-running":""}`} role="status"><span/>{isSimulating?"Updating":status==="ready"?"Up to date":status==="cancelled"?"Cancelled":status==="error"?"Needs attention":"Ready to plan"}</span>
          <button ref={menuRef} className="plan-menu-button" onClick={()=>setIsMobileMenuOpen(true)} aria-label="Edit plan" aria-expanded={isMobileMenuOpen} aria-controls="plan-editor"><Menu size={18} aria-hidden="true"/>Edit plan</button>
        </div>
      </header>
      <div className="app-workspace">
        <Sidebar isMobileMenuOpen={isMobileMenuOpen} setIsMobileMenuOpen={setIsMobileMenuOpen} returnFocusRef={menuRef}/>
        <div ref={mainRef} className="outlook-workspace"><MainContent/></div>
      </div>
    </div>
  );
};
export default App;
