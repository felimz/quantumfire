import React, { useEffect, useRef, useState } from "react";
import { ArrowRight, BarChart2, SlidersHorizontal, User, Wallet, X } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { useSimulationStore } from "../../store/useSimulationStore";
import LifeIncomeTab from "../sidebar/LifeIncomeTab";
import WealthSavingsTab from "../sidebar/WealthSavingsTab";
import StrategyTab from "../sidebar/StrategyTab";
import MarketTab from "../sidebar/MarketTab";

const TABS=[{name:"Life & Income",icon:User},{name:"Wealth & Savings",icon:Wallet},{name:"Strategy",icon:SlidersHorizontal},{name:"Market",icon:BarChart2}] as const;
type Tab=typeof TABS[number]["name"];
interface SidebarProps {
  isMobileMenuOpen:boolean;
  setIsMobileMenuOpen:(open:boolean)=>void;
  returnFocusRef:React.RefObject<HTMLButtonElement>;
}
const Sidebar:React.FC<SidebarProps>=({isMobileMenuOpen,setIsMobileMenuOpen,returnFocusRef})=>{
  const [activeTab,setActiveTab]=useState<Tab>("Life & Income");
  const [mode,setMode]=useState<"simple"|"pro">("pro");
  const panelRef=useRef<HTMLElement>(null);
  const {params,updateParam,updateParams,updateStrategy}=useSimulationStore(useShallow(state=>({params:state.params,updateParam:state.updateParam,updateParams:state.updateParams,updateStrategy:state.updateStrategy})));
  const activeIndex=TABS.findIndex(t=>t.name===activeTab);
  useEffect(()=>{
    if(!isMobileMenuOpen)return;
    const panel=panelRef.current!;
    panel.querySelector<HTMLButtonElement>(".close-plan")?.focus();
    const keys=(event:KeyboardEvent)=>{
      if(event.key==="Escape"){event.preventDefault();setIsMobileMenuOpen(false);return;}
      if(event.key!=="Tab")return;
      const controls=[...panel.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), summary, [tabindex="0"]')].filter(el=>el.getClientRects().length>0);
      const first=controls[0],last=controls.at(-1);
      if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}
      else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
    };
    const resize=()=>{if(window.innerWidth>=960)setIsMobileMenuOpen(false);};
    document.addEventListener("keydown",keys);window.addEventListener("resize",resize);
    return ()=>{document.removeEventListener("keydown",keys);window.removeEventListener("resize",resize);returnFocusRef.current?.focus();};
  },[isMobileMenuOpen,setIsMobileMenuOpen,returnFocusRef]);
  return <>
    {isMobileMenuOpen?<div className="plan-backdrop" onClick={()=>setIsMobileMenuOpen(false)} aria-hidden="true"/>:null}
    <aside ref={panelRef} id="plan-editor" className={`plan-sidebar ${isMobileMenuOpen?"is-open":""}`} role={isMobileMenuOpen?"dialog":undefined} aria-modal={isMobileMenuOpen?true:undefined} aria-labelledby="plan-title">
      <div className="plan-intro"><button className="close-plan icon-button" aria-label="Close plan" onClick={()=>setIsMobileMenuOpen(false)}><X size={18}/></button><h2 id="plan-title">Your plan<span>.</span></h2><div className="plan-mode"><div className="segmented-control" aria-label="Settings detail">
        <button aria-pressed={mode==="simple"} onClick={()=>setMode("simple")}>Simple</button><button aria-pressed={mode==="pro"} onClick={()=>setMode("pro")}>Pro</button>
      </div></div></div>
      <div className="plan-tabs" role="tablist" aria-label="Plan sections" onKeyDown={e=>{
        if(!["ArrowRight","ArrowLeft","ArrowDown","ArrowUp","Home","End"].includes(e.key))return;
        e.preventDefault();const next=e.key==="Home"?0:e.key==="End"?TABS.length-1:(activeIndex+(["ArrowRight","ArrowDown"].includes(e.key)?1:-1)+TABS.length)%TABS.length;
        setActiveTab(TABS[next].name);document.getElementById(`plan-tab-${next}`)?.focus();
      }}>
        {TABS.map(({name,icon:Icon},i)=><button key={name} id={`plan-tab-${i}`} role="tab" tabIndex={activeTab===name?0:-1} aria-selected={activeTab===name} aria-controls="plan-fields" onClick={()=>setActiveTab(name)}><Icon size={16} strokeWidth={1.6} aria-hidden="true"/>{name}</button>)}
      </div>
      <div id="plan-fields" role="tabpanel" aria-labelledby={`plan-tab-${activeIndex}`} className="plan-fields">
        {activeTab==="Life & Income"?<LifeIncomeTab params={params} updateParam={updateParam} mode={mode}/>:null}
        {activeTab==="Wealth & Savings"?<WealthSavingsTab params={params} updateParam={updateParam} mode={mode}/>:null}
        {activeTab==="Strategy"?<StrategyTab params={params} updateParam={updateParam} updateParams={updateParams} updateStrategy={updateStrategy} mode={mode}/>:null}
        {activeTab==="Market"?<MarketTab params={params} updateParam={updateParam} updateParams={updateParams} mode={mode}/>:null}
      </div>
      <div className="plan-footer"><span className="saved-dot"/>Updates automatically.<button className="view-outlook-button" onClick={()=>setIsMobileMenuOpen(false)}>View my outlook<ArrowRight size={16}/></button></div>
    </aside>
  </>;
};
export default Sidebar;
