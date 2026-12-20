import {describe,it,expect} from "vitest";
import {prepareTradeDate,openingTaxablePurchaseDate} from "../tradeDate";
import {TaxableLotTracker} from "../portfolio";
import {TwoAssetTaxableAccount} from "../assetAllocation";
const date=prepareTradeDate;

describe("calendar holding periods at modeled annual boundaries",()=>{
  it.each([
    ["2025-01-01","2026-01-01",false],
    ["2025-01-01","2026-12-31",true],
    ["2025-12-31","2026-12-31",false],
    ["2025-12-31","2027-01-01",true],
    ["2024-02-29","2025-01-01",false],
    ["2024-02-29","2025-12-31",true],
  ])("classifies a %s purchase sold %s",(purchase,sold,long)=>{
    const book=new TaxableLotTracker(1000,0.5,date(purchase));
    const quote=book.prepareSale(date(sold)).quote(400);
    expect(quote).toMatchObject({grossSold:400,realizedGains:200,realizedLosses:0,
      shortTermGains:long ? 0 : 200,longTermGains:long ? 200 : 0});
  });
  it("keeps separate opening/closing purchase dates and FIFO/HIFO character",()=>{
    const book=new TaxableLotTracker(1000,0.5,date("2025-01-01"));
    book.addContribution(1000,date("2025-12-31"));
    book.applyGrowth(2,date("2026-12-31"));
    const hifo=book.prepareSale(date("2026-12-31"),"HIFO").quote(1000);
    const fifo=book.prepareSale(date("2026-12-31"),"FIFO").quote(1000);
    expect(hifo).toMatchObject({shortTermGains:500,longTermGains:0});
    expect(fifo).toMatchObject({shortTermGains:0,longTermGains:750});
    expect(book.getTotalValue()).toBe(4000);
    expect(book.getTotalBasis()).toBe(1500);
  });
  it("rejects invalid, forged, mixed and backward contexts before mutation",()=>{
    for(const invalid of ["2025-02-29","1900-02-29","2026-13-01","2026-01-00","2026-1-1"])
      expect(()=>date(invalid)).toThrow();
    expect(date("2000-02-29").iso).toBe("2000-02-29");
    const book=new TaxableLotTracker(1000,1,date("2025-01-01"));
    book.applyGrowth(2,date("2026-12-31"));
    expect(()=>book.prepareSale(date("2026-01-01"))).toThrow("Backward");
    expect(()=>book.addContribution(100,1)).toThrow("mixed");
    expect(()=>book.prepareSale({...date("2026-12-31")})).toThrow("prepared");
    expect(()=>book.applyGrowth(0,date("2026-06-01"))).toThrow("annual boundary");
    expect(()=>book.prepareSale(Infinity)).toThrow("mixed");
    expect(book.getTotalValue()).toBe(2000);
    expect(book.getTotalBasis()).toBe(1000);
  });
  it("recognizes a total loss at its dated closing and cannot revive old shares",()=>{
    const book=new TwoAssetTaxableAccount(1000,1,date("2025-01-01"),1);
    book.applyMarketGrowth(0,1,date("2026-12-31"));
    expect(book.prepareSale(date("2026-12-31")).commit(0).longTermGains).toBe(-1000);
    book.addContribution(100,date("2027-01-01"));
    expect(book.positions()).toEqual({equity:100,bonds:0});
    expect(book.getTotalBasis()).toBe(100);
    expect(book.prepareSale(date("2027-01-01")).quote(0).longTermGains).toBe(0);
  });
  it("uses a disclosed conservative date for year-only initial history",()=>{
    expect(openingTaxablePurchaseDate(2025,2026,"").iso).toBe("2025-12-31");
    expect(openingTaxablePurchaseDate(2026,2026,"").iso).toBe("2026-01-01");
    expect(openingTaxablePurchaseDate(2025,2026,"2025-01-01").iso).toBe("2025-01-01");
  });
});
