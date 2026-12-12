import { normalizeMoney } from './finance';

export type CashflowExpense = { amount: unknown; category?: string | null; expense_day?: string | null; expense_date?: string | null; created_at?: string | null; is_recurring?: boolean | null };
export type CashflowCommitment = { title: string; amount: unknown; due_date: string; recurrence?: 'once'|'weekly'|'monthly'|'yearly'|null; is_subscription?: boolean };

export function dateKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
}

export function currentMonthForecastWindow(now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const monthStartDate = new Date(today.getFullYear(), today.getMonth(), 1);
  const monthEndDate = new Date(today.getFullYear(), today.getMonth() + 1, 0);
  return {
    today: dateKey(today),
    monthStart: dateKey(monthStartDate),
    monthEnd: dateKey(monthEndDate),
    daysElapsed: today.getDate() - 1,
    daysRemaining: monthEndDate.getDate() - today.getDate() + 1,
    monthLabel: today.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }),
  };
}

export function projectCashflow(input: {
  balance: number; expectedIncome?: number; incomeDate?: string|null; incomeRecurrence?: 'once'|'weekly'|'biweekly'|'monthly'; incomeDelayDays?: number; incomeReliability?: 'low'|'medium'|'high';
  expenses: CashflowExpense[]; commitments: CashflowCommitment[];
  plannedPurchases?: Array<{amount: unknown; planned_for: string}>; days?: number;
}) {
  const window = currentMonthForecastWindow();
  const today = new Date(`${window.today}T12:00:00`);
  const horizon = Math.max(1, Math.min(input.days ?? window.daysRemaining, window.daysRemaining));
  const valid = input.expenses.map(e => ({...e, amount: normalizeMoney(e.amount), date:(e.expense_day||e.expense_date||e.created_at||'').slice(0,10)}))
    .filter(e => e.amount > 0 && e.date?.slice(0,7) === window.today.slice(0,7) && e.date < window.today);
  const monthToDateSpend = valid.reduce((sum,e)=>sum+e.amount,0);
  const daily = window.daysElapsed ? monthToDateSpend / window.daysElapsed : 0;
  const daysSinceFirst = window.daysElapsed;
  const observedDays = new Set(valid.map(e=>e.date)).size;
  const hasHistory = window.daysElapsed >= 7 && observedDays >= 5;
  const result = [] as Array<{date:string;balance:number;best:number;worst:number;outflows:number;inflows:number;confirmed:number;predicted:number}>;
  let running = normalizeMoney(input.balance);let bestRunning=running;let worstRunning=running;
  for(let i=0;i<horizon;i++) {
    const d=new Date(today); d.setDate(d.getDate()+i); const key=dateKey(d);
    let inflows=0, confirmed=0, predicted=0;
    const expectedDate=input.incomeDate?new Date(`${input.incomeDate}T12:00:00`):null;
    let incomeToday=Boolean(expectedDate&&key===input.incomeDate);
    if(expectedDate&&input.incomeRecurrence&&input.incomeRecurrence!=='once'&&d>=expectedDate){
      const elapsed=Math.floor((d.getTime()-expectedDate.getTime())/86400000);
      if(input.incomeRecurrence==='weekly')incomeToday=elapsed%7===0;
      if(input.incomeRecurrence==='biweekly')incomeToday=elapsed%14===0;
      if(input.incomeRecurrence==='monthly')incomeToday=d.getDate()===Math.min(expectedDate.getDate(),new Date(d.getFullYear(),d.getMonth()+1,0).getDate());
    }
    if(incomeToday)inflows+=normalizeMoney(input.expectedIncome);
    for(const c of input.commitments) {
      const due=new Date(`${c.due_date}T12:00:00`); let dueToday=key===c.due_date;
      if(c.recurrence && c.recurrence!=='once') {
        if(c.recurrence==='weekly') dueToday = key>=c.due_date && (d.getTime()-due.getTime())% (7*86400000)===0;
        if(c.recurrence==='monthly') dueToday = key>=c.due_date && d.getDate()===Math.min(due.getDate(),new Date(d.getFullYear(),d.getMonth()+1,0).getDate());
        if(c.recurrence==='yearly') dueToday = key>=c.due_date && d.getDate()===due.getDate() && d.getMonth()===due.getMonth();
      }
      if(dueToday) confirmed+=normalizeMoney(c.amount);
    }
    for(const p of input.plannedPurchases||[]) if(p.planned_for===key) confirmed+=normalizeMoney(p.amount);
    const expenseForecast=i===0?0:daily;
    predicted=expenseForecast;
    const outflows=confirmed+predicted;
    running+=inflows-outflows;
    const uncertainIncome=incomeToday?normalizeMoney(input.expectedIncome):0;
    bestRunning+=inflows-outflows+uncertainIncome*.2+predicted*.35;
    const delayedIncome=input.incomeDelayDays&&expectedDate&&key===dateKey(new Date(expectedDate.getTime()+input.incomeDelayDays*86400000))?normalizeMoney(input.expectedIncome):0;
    worstRunning+=-(outflows+daily*.4)+(inflows-uncertainIncome+delayedIncome);
    result.push({date:key,balance:Math.round(running*100)/100,best:Math.round(bestRunning*100)/100,worst:Math.round(worstRunning*100)/100,outflows,inflows,confirmed,predicted});
  }
  const scheduleConfidence=input.incomeReliability||'low';
  const confidence=hasHistory&&Boolean(input.incomeDate)&&scheduleConfidence==='high'?'high':hasHistory?'medium':'low';
  return {daily:result, startingBalance:normalizeMoney(input.balance), averageDailySpend:Math.round(daily*100)/100, monthToDateSpend:Math.round(monthToDateSpend*100)/100, confidence, observedDays, daysSinceFirst, daysRemaining:horizon, monthStart:window.monthStart, monthEnd:window.monthEnd};
}

export function simulatePurchase(input:{balance:number;amount:number;plannedDate:string;dailySpend:number;commitments:Array<{amount:unknown;due_date:string}>;income?:number;incomeDate?:string|null}) {
  const plan=new Date(`${input.plannedDate}T12:00:00`); const today=new Date(); today.setHours(0,0,0,0);
  const days=Math.max(0,Math.min(366,Math.ceil((plan.getTime()-today.getTime())/86400000)));
  const bills=input.commitments.filter(c=>c.due_date>=dateKey(today)&&c.due_date<=input.plannedDate).reduce((s,c)=>s+normalizeMoney(c.amount),0);
  const income=input.incomeDate && input.incomeDate<=input.plannedDate?normalizeMoney(input.income):0;
  const projectedBefore=normalizeMoney(input.balance)-normalizeMoney(input.dailySpend)*days-bills+income;
  return {days,projectedBefore:Math.round(projectedBefore*100)/100,projectedAfter:Math.round((projectedBefore-normalizeMoney(input.amount))*100)/100,shortfall:Math.max(0,normalizeMoney(input.amount)-Math.max(0,projectedBefore)),safe:projectedBefore>=normalizeMoney(input.amount)};
}

export function classifyTransaction(text:string) {
  const value=text.toLowerCase();
  const options:[RegExp,string][]=[[/swiggy|zomato|restaurant|cafe|food|pizza|blinkit|zepto/,'Food'],[/uber|ola|metro|fuel|petrol|rapido|irctc|bus/,'Transport'],[/electric|water bill|internet|recharge|rent|emi|insurance|netflix|spotify|prime video/,'Bills'],[/pharmacy|hospital|clinic|doctor|medical/,'Health'],[/amazon|flipkart|myntra|shopping|store/,'Shopping']];
  return options.find(([pattern])=>pattern.test(value))?.[1]||'Others';
}

export function detectRecurringTransactions(rows: Array<any>) {
  const groups=new Map<string,any[]>();
  for(const row of rows){
    const title=String(row.merchant||row.expense||row.description||'').trim();if(!title)continue;
    const normalized=title.toLowerCase().replace(/\b\d{4,}\b/g,'').replace(/\b\d{1,2}[/-]\d{1,2}\b/g,'').replace(/[^a-z0-9]+/g,' ').trim();
    const key=`${normalized}|${row.category||'Others'}`;const list=groups.get(key)||[];list.push({...row,_title:title});groups.set(key,list);
  }
  const suggestions:any[]=[];
  for(const [,list] of groups){
    if(list.length<3)continue;
    const ordered=list
      .map(x=>({...x,_date:new Date(`${(x.expense_day||x.expense_date||x.created_at||'').slice(0,10)}T12:00:00`)}))
      .filter(x=>!Number.isNaN(x._date.getTime()))
      .sort((a,b)=>a._date.getTime()-b._date.getTime());
    if(ordered.length<3)continue;
    const tail=ordered.slice(-4);const gaps=tail.slice(1).map((x,i)=>Math.round((x._date-tail[i]._date)/86400000));const avgGap=gaps.reduce((n,x)=>n+x,0)/gaps.length;const monthly=avgGap>=25&&avgGap<=38;const weekly=avgGap>=6&&avgGap<=9;if(!monthly&&!weekly)continue;
    const amounts=tail.map(x=>normalizeMoney(x.amount));const mean=amounts.reduce((n,x)=>n+x,0)/amounts.length;const variance=mean?Math.max(...amounts.map(x=>Math.abs(x-mean)/mean)):1;if(variance>0.2)continue;
    const last=tail[tail.length-1];const next=new Date(last._date);next.setDate(next.getDate()+Math.round(avgGap));suggestions.push({merchant:last._title,category:last.category||'Others',amount:Math.round(mean*100)/100,recurrence:weekly?'weekly':'monthly',nextDate:dateKey(next),confidence:Math.max(.55,Math.min(.95,1-variance)),count:ordered.length});
  }
  return suggestions.sort((a,b)=>b.confidence-a.confidence);
}

export function buildWeeklyRecap(rows:Array<any>,now=new Date()) {
  const dayStart=(d:Date)=>{const x=new Date(d);x.setHours(0,0,0,0);return x};
  const end=dayStart(now);const weekStart=new Date(end);weekStart.setDate(end.getDate()-6);const previousStart=new Date(weekStart);previousStart.setDate(weekStart.getDate()-7);
  const dated=rows.map(r=>({...r,_date:new Date(`${(r.expense_day||r.expense_date||r.created_at||'').slice(0,10)}T12:00:00`)})).filter(r=>!Number.isNaN(r._date.getTime()));
  const current=dated.filter(r=>r._date>=weekStart&&r._date<=end);const previous=dated.filter(r=>r._date>=previousStart&&r._date<weekStart);
  const total=(xs:any[])=>xs.reduce((n,x)=>n+normalizeMoney(x.amount),0);const categories:Record<string,number>={};current.forEach(x=>categories[x.category||'Others']=(categories[x.category||'Others']||0)+normalizeMoney(x.amount));
  const top=Object.entries(categories).sort((a,b)=>b[1]-a[1])[0];const currentTotal=total(current),previousTotal=total(previous);const change=previousTotal?Math.round((currentTotal-previousTotal)/previousTotal*100):null;
  return {total:currentTotal,previousTotal,change,topCategory:top?.[0]||null,topAmount:top?.[1]||0,daysWithSpending:new Set(current.map(x=>dateKey(x._date))).size,transactionCount:current.length};
}

export function detectSpendingAnomalies(rows:Array<any>,now=new Date()) {
  const month=now.getMonth(),year=now.getFullYear();const prevDate=new Date(year,month-1,1);const key=(d:Date)=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`;
  const currentKey=key(now),previousKey=key(prevDate);const sums=new Map<string,{current:number;previous:number}>();
  rows.forEach(r=>{const date=(r.expense_day||r.expense_date||r.created_at||'').slice(0,10);const monthKey=date.slice(0,7);if(monthKey!==currentKey&&monthKey!==previousKey)return;const cat=r.category||'Others';const val=sums.get(cat)||{current:0,previous:0};if(monthKey===currentKey)val.current+=normalizeMoney(r.amount);else val.previous+=normalizeMoney(r.amount);sums.set(cat,val)});
  return [...sums.entries()].map(([category,x])=>({category,...x,change:x.previous?Math.round((x.current-x.previous)/x.previous*100):null})).filter(x=>x.previous>=500&&x.current-x.previous>=500&&x.change!==null&&x.change>=30).sort((a,b)=>(b.current-b.previous)-(a.current-a.previous));
}

export function parseStatementCsv(content:string) {
  const rows:string[][]=[]; let row:string[]=[]; let cell=''; let quote=false;
  for(let i=0;i<content.length;i++) { const c=content[i]; if(c==='"'&&content[i+1]==='"'&&quote){cell+='"';i++;} else if(c==='"'){quote=!quote;} else if(c===','&&!quote){row.push(cell.trim());cell='';} else if((c==='\n'||c==='\r')&&!quote){if(c==='\r'&&content[i+1]==='\n')i++;row.push(cell.trim());if(row.some(Boolean))rows.push(row);row=[];cell='';}else cell+=c; }
  row.push(cell.trim()); if(row.some(Boolean))rows.push(row);
  if(rows.length<2) return [];
  const header=rows.shift()!.map(x=>x.toLowerCase().replace(/[^a-z0-9]+/g,''));
  const idx=(terms:string[])=>header.findIndex(h=>terms.includes(h));
  const di=idx(['date','transactiondate','valuedate','txndate']); const ti=idx(['description','narration','merchant','details','transactiondetails','particulars']);
  const ai=idx(['amount','transactionamount','debitamount','withdrawal']); const debi=idx(['debit','withdrawal','debitamount']); const cri=idx(['credit','deposit','creditamount']);
  const typei=idx(['type','drcr','transactiontype']); const out:any[]=[];
  for(const r of rows){
    const rawDate=di>=0?r[di]||'':''; let day='';
    if(/^\d{4}-\d{2}-\d{2}/.test(rawDate))day=rawDate.slice(0,10); else {const m=rawDate.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);if(m){const year=Number(m[3])<100?2000+Number(m[3]):Number(m[3]);day=`${year}-${String(Number(m[2])).padStart(2,'0')}-${String(Number(m[1])).padStart(2,'0')}`;}}
    const desc=ti>=0?r[ti]||'Imported transaction':'';
    const debit=debi>=0?normalizeMoney(r[debi].replace(/[₹,\s]/g,'')):0; const credit=cri>=0?normalizeMoney(r[cri].replace(/[₹,\s]/g,'')):0;
    const amt=ai>=0?Math.abs(normalizeMoney(r[ai].replace(/[₹,\s]/g,''))):Math.max(debit,credit);
    if(!day||amt<=0||!desc)continue;
    const typ=typei>=0?(r[typei]||'').toLowerCase():''; const direction=credit>0||/credit|deposit|income/.test(typ)?'income':'expense';
    const idempotencyKey=`csv-${day}-${amt.toFixed(2)}-${desc.toLowerCase().replace(/[^a-z0-9]+/g,'').slice(0,48)}-${out.length}`;
    out.push({merchant:desc.slice(0,120),description:desc.slice(0,250),category:classifyTransaction(desc),amount:amt,direction,occurred_on:day,confidence:0.72,idempotency_key:idempotencyKey,original_reference:`${rawDate}|${desc}|${amt}`});
  }
  return out;
}
