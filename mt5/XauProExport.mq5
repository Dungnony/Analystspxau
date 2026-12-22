#property strict
#property script_show_inputs
#property description "Export gold deal history to the local XAU Pro demo journal"

input int DaysBack = 7; // Broker-server days to export (use one UTC offset per export)
input datetime EndTime = 0; // Broker-server end time; zero means now

bool ExportDeals(const int file, const datetime start, const datetime end, int &count)
{
   if(!HistorySelect(start,end))
      return false;
   ulong positions[];
   for(int i=0;i<HistoryDealsTotal();i++)
   {
      ulong ticket=HistoryDealGetTicket(i);
      if(ticket==0) return false;
      if(HistoryDealGetString(ticket,DEAL_SYMBOL)!=_Symbol) continue;
      long entry=HistoryDealGetInteger(ticket,DEAL_ENTRY);
      if(entry!=DEAL_ENTRY_OUT && entry!=DEAL_ENTRY_OUT_BY) continue;
      int n=ArraySize(positions);
      if(ArrayResize(positions,n+1,128)!=n+1) return false;
      positions[n]=(ulong)HistoryDealGetInteger(ticket,DEAL_POSITION_ID);
   }
   ArraySort(positions);
   for(int k=0;k<ArraySize(positions);k++)
   {
      if(k>0 && positions[k]==positions[k-1]) continue;
      if(!HistorySelectByPosition(positions[k])) return false;
      // Include complete positions only. A partial exit or reversal must never
      // appear as a closed round trip in a truncated export.
      bool eligible=true;
      double incoming=0,outgoing=0;
      const int total=HistoryDealsTotal();
      for(int j=0;j<total;j++)
      {
         ulong t=HistoryDealGetTicket(j);
         if(t==0) return false;
         long type=HistoryDealGetInteger(t,DEAL_TYPE);
         if(type!=DEAL_TYPE_BUY && type!=DEAL_TYPE_SELL) continue;
         datetime time=(datetime)HistoryDealGetInteger(t,DEAL_TIME);
         long direction=HistoryDealGetInteger(t,DEAL_ENTRY);
         double volume=HistoryDealGetDouble(t,DEAL_VOLUME);
         if(time<start || time>end || HistoryDealGetString(t,DEAL_SYMBOL)!=_Symbol) eligible=false;
         if(direction==DEAL_ENTRY_IN) incoming+=volume;
         else if(direction==DEAL_ENTRY_OUT || direction==DEAL_ENTRY_OUT_BY) outgoing+=volume;
         else eligible=false;
      }
      if(!eligible || incoming<=0 || MathAbs(incoming-outgoing)>0.00000001) continue;
      for(int j=0;j<total;j++)
      {
         ulong t=HistoryDealGetTicket(j);
         if(t==0) return false;
         long type=HistoryDealGetInteger(t,DEAL_TYPE);
         if(type!=DEAL_TYPE_BUY && type!=DEAL_TYPE_SELL) continue;
         long direction=HistoryDealGetInteger(t,DEAL_ENTRY);
         double commission;
         if(!HistoryDealGetDouble(t,DEAL_COMMISSION,commission)) return false;
         // Positive commission may be a rebate; leave it unpriced in the journal.
         string fee=commission<=0 ? DoubleToString(commission,8) : "";
         if(FileWrite(file,(string)t,(string)positions[k],
            TimeToString((datetime)HistoryDealGetInteger(t,DEAL_TIME),TIME_DATE|TIME_SECONDS),
            type==DEAL_TYPE_BUY?"buy":"sell",direction==DEAL_ENTRY_IN?"in":"out",
            DoubleToString(HistoryDealGetDouble(t,DEAL_VOLUME),8),"XAUUSD",
            DoubleToString(HistoryDealGetDouble(t,DEAL_PRICE),_Digits),fee)==0) return false;
         count++;
      }
   }
   return true;
}

string ScopePart(const string value)
{
   string encoded="";
   for(int i=0;i<StringLen(value);i++)encoded+=StringFormat("%04X",StringGetCharacter(value,i));
   return encoded;
}
void OnStart()
{
   const datetime end=EndTime==0 ? TimeCurrent() : EndTime;
   const double contract=SymbolInfoDouble(_Symbol,SYMBOL_TRADE_CONTRACT_SIZE);
   if(DaysBack<1 || DaysBack>366 || end<=0 || end>TimeCurrent() || contract<=0 ||
      SymbolInfoString(_Symbol,SYMBOL_CURRENCY_BASE)!="XAU" ||
      SymbolInfoString(_Symbol,SYMBOL_CURRENCY_PROFIT)!="USD")
   {
      Alert("Select an XAU/USD chart and a valid period of 1-366 days.");
      return;
   }
   const string name="XauPro-"+(string)end+"-"+(string)GetTickCount64()+".csv";
   string temp=name+".part";
   int file=FileOpen(temp,FILE_WRITE|FILE_CSV|FILE_ANSI,';',CP_UTF8);
   if(file==INVALID_HANDLE) { Alert("Cannot open export file: ",GetLastError()); return; }
   int count=0;
   bool ok=FileWrite(file,"XAU_PRO_MT5_V1",AccountInfoString(ACCOUNT_CURRENCY),DoubleToString(contract,8))>0 &&
           FileWrite(file,"XAU_PRO_SCOPE",(string)AccountInfoInteger(ACCOUNT_LOGIN)+"-"+ScopePart(AccountInfoString(ACCOUNT_SERVER))+"-"+ScopePart(_Symbol))>0 &&
           FileWrite(file,"Deal","Position ID","Time","Type","Direction","Volume","Symbol","Price","Commission")>0 &&
           ExportDeals(file,end-DaysBack*86400,end,count);
   FileClose(file);
   if(!ok || count==0 || !FileMove(temp,0,name,0))
   {
      FileDelete(temp);
      Alert(ok && count==0 ? "No complete XAU/USD positions in this period." : "Export failed. See Experts log.");
      return;
   }
   Print("XAU Pro: ",count," deals. File: ",TerminalInfoString(TERMINAL_DATA_PATH),"\\MQL5\\Files\\",name);
   Alert("Exported ",count," deals to MQL5/Files/",name);
}
