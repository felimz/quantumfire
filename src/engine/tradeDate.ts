/** Calendar dates for the supported annual opening/closing trade convention. */
export interface PreparedTradeDate {
  readonly iso: string;
  readonly code: number;
  readonly year: number;
  readonly annualBoundary: boolean;
}
const preparedDates=new WeakSet<object>();
export function prepareTradeDate(iso:string):Readonly<PreparedTradeDate> {
  if(typeof iso!=="string" || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) throw new Error("Invalid trade date");
  const year=Number(iso.slice(0,4)),month=Number(iso.slice(5,7)),day=Number(iso.slice(8,10));
  const leap=year%4===0 && (year%100!==0 || year%400===0);
  const days=[31,leap ? 29 : 28,31,30,31,30,31,31,30,31,30,31];
  if(year<1800 || year>2500 || month<1 || month>12 || day<1 || day>days[month-1]) throw new Error("Invalid trade date");
  const date=Object.freeze({iso,year,code:year*10000+month*100+day,annualBoundary:(month===1&&day===1)||(month===12&&day===31)});
  preparedDates.add(date);return date;
}
/** Numeric annual indices remain available solely for isolated legacy fixtures. */
export type TradeTime=number|Readonly<PreparedTradeDate>;
export function tradeTimeCode(time:TradeTime,dated:boolean,annualBoundary=false,allowInfinity=false):number {
  if(typeof time==="number") {
    if(dated || (!Number.isFinite(time) && !(allowInfinity && time===Infinity)) ||
      (Number.isFinite(time) && !Number.isInteger(time))) throw new Error("Invalid or mixed lot time convention");
    return time;
  }
  if(!dated || !time || !preparedDates.has(time) || (annualBoundary && !time.annualBoundary))
    throw new Error("Dated lot transactions require a prepared annual boundary");
  return time.code;
}
/** Every supported sale is Jan 1/Dec 31; arbitrary initial purchase dates are valid. */
export function isLongTermAtAnnualBoundary(purchaseCode:number,saleCode:number):boolean {
  return saleCode>purchaseCode+10000;
}
export function openingTaxablePurchaseDate(purchaseYear:number,baseTaxYear:number,suppliedDate:string):Readonly<PreparedTradeDate> {
  // A year-only opening lot uses the latest possible date, conservatively.
  // A base-year opening lot can only have been acquired on the opening date.
  return prepareTradeDate(suppliedDate || `${purchaseYear}-${purchaseYear===baseTaxYear ? "01-01" : "12-31"}`);
}
