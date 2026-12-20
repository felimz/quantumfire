import React from "react";
import type {LucideIcon} from "lucide-react";
interface MetricsCardProps {label:string;value:string;icon:LucideIcon;trend?:"positive"|"negative"|"neutral";subtext?:string}
const MetricsCard:React.FC<MetricsCardProps>=({label,value,icon:Icon,trend,subtext})=><div className={`outcome-metric ${trend?`metric-${trend}`:""}`}>
  <div><p className="metric-label"><Icon size={14} aria-hidden="true"/>{label}</p><h4>{value}</h4>{subtext?<p className="metric-note">{subtext}</p>:null}</div>
</div>;
export default React.memo(MetricsCard);
