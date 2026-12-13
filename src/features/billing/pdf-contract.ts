export type InvoicePdfLine = { category?:string; name:string; unit:string; quantity:number; price:number; taxable:boolean; subtotal:number };
export type InvoicePdfData = {
  number:string; date:string;
  /** The issuing business's own invoice details; null when no business is selected (legacy mode). */
  from:{name:string;lines:string[]}|null; period?:{from:string;to:string}; branch:{name:string;address:string};
  lines:InvoicePdfLine[]; subtotal:number; tax:number; total:number;
  draft:boolean; payment?:"UNPAID"|"PAID"; paymentNeedsReview?:boolean;
  orders?:{number:number;date:string;total:number}[];
};
export type InvoicePdfKind = "individual" | "combined";
export function invoicePdfUrl(kind:InvoicePdfKind,id:string){return `/api/invoices/${kind}/${encodeURIComponent(id)}/pdf`;}
