#property strict
#property description "Read-only M5 Price Action + SMC alerts for XAU/USD"
input int BrokerUtcOffsetMinutes=999; // Example: +120 for UTC+02; update when DST changes
input double MinHistoricalWinPct=55.0;
input bool PopupAlerts=true;
input bool PushToMobile=false;

const string endpoint="http://127.0.0.1:18765/m5";
long lastAlertBar=0;
string scope;

// Encode broker/symbol verbatim without allowing separators in file names.
string ScopePart(const string value)
{
   string encoded="";
   for(int i=0;i<StringLen(value);i++)encoded+=StringFormat("%04X",StringGetCharacter(value,i));
   return encoded;
}

// Publish a complete event once, including when two charts see the same bar.
// Return 1 for a new event, 0 for an existing event, -1 on a storage error.
int RecordSignal(const string &f[],const MqlTick &q)
{
   string path="XauProSignals\\"+scope+"\\"+IntegerToString(StringToInteger(f[1]))+".csv";
   if(FileIsExist(path))return 0;
   string temp=path+"."+(string)ChartID()+".part";
   int h=FileOpen(temp,FILE_WRITE|FILE_CSV|FILE_ANSI,';',CP_UTF8);
   if(h==INVALID_HANDLE)return -1;
   long emitted=(long)TimeGMT()*1000;
   bool ok=FileWrite(h,"XAU_PRO_SIGNAL_V1",scope)>0 &&
      FileWrite(h,"BarUTCms","AlertUTCms","ExpiryUTCms","Side","Bid","Ask","Spread","Entry","SL","TP1","TP2","Pattern","SMC","HistoricalWins","HistoricalRate")>0 &&
      FileWrite(h,f[1],(string)emitted,(string)(StringToInteger(f[11])*1000),f[2],
         DoubleToString(q.bid,_Digits),DoubleToString(q.ask,_Digits),DoubleToString(q.ask-q.bid,_Digits),
         f[3],f[4],f[5],f[6],f[7],f[8],f[9],f[10])>0;
   FileClose(h);
   if(ok && FileMove(temp,0,path,0))return 1;
   FileDelete(temp);
   if(FileIsExist(path))return 0;
   return -1;
}

int OnInit()
{
   if(_Period!=PERIOD_M5 || SymbolInfoString(_Symbol,SYMBOL_CURRENCY_BASE)!="XAU" ||
      SymbolInfoString(_Symbol,SYMBOL_CURRENCY_PROFIT)!="USD" ||
      MathAbs(BrokerUtcOffsetMinutes)>840 || MinHistoricalWinPct<50 || MinHistoricalWinPct>100)
   {
      Print("Select XAU/USD M5, set broker UTC offset in minutes and threshold 50-100.");
      return INIT_PARAMETERS_INCORRECT;
   }
   scope=(string)AccountInfoInteger(ACCOUNT_LOGIN)+"-"+ScopePart(AccountInfoString(ACCOUNT_SERVER))+"-"+ScopePart(_Symbol);
   if(!EventSetTimer(5)) return INIT_FAILED;
   OnTimer();
   return INIT_SUCCEEDED;
}
void OnDeinit(const int reason){ EventKillTimer(); Comment(""); }

bool PackBars(ENUM_TIMEFRAMES tf,string &out)
{
   MqlRates rows[];
   const int n=CopyRates(_Symbol,tf,0,300,rows);
   if(n<60)return false;
   out="[";
   for(int i=0;i<n;i++)
   {
      long utc=((long)rows[i].time-BrokerUtcOffsetMinutes*60)*1000;
      if(i>0)out+=",";
      out+=StringFormat("[%I64d,%s,%s,%s,%s,%I64d]",utc,DoubleToString(rows[i].open,_Digits),
         DoubleToString(rows[i].high,_Digits),DoubleToString(rows[i].low,_Digits),
         DoubleToString(rows[i].close,_Digits),rows[i].tick_volume);
   }
   out+="]";
   return true;
}
void OnTimer()
{
   MqlTick q;
   if(!TerminalInfoInteger(TERMINAL_CONNECTED) || !SymbolInfoTick(_Symbol,q))
   {Comment("XAU Pro | Waiting for broker connection");return;}
   if(PositionSelect(_Symbol)){Comment("XAU Pro | Position already open");return;}
   for(int i=OrdersTotal()-1;i>=0;i--)
      if(OrderGetTicket(i)>0 && OrderGetString(ORDER_SYMBOL)==_Symbol)
      {Comment("XAU Pro | Pending order already exists");return;}
   string m5,h1,h4;
   if(!PackBars(PERIOD_M5,m5) || !PackBars(PERIOD_H1,h1) || !PackBars(PERIOD_H4,h4))
   {Comment("XAU Pro | Loading M5/H1/H4 history");return;}
   string body=StringFormat("{\"tick\":%I64d,\"bid\":%s,\"ask\":%s,\"minRate\":%s,\"m5\":%s,\"h1\":%s,\"h4\":%s}",
      q.time_msc-(long)BrokerUtcOffsetMinutes*60000,DoubleToString(q.bid,_Digits),DoubleToString(q.ask,_Digits),
      DoubleToString(MinHistoricalWinPct,2),m5,h1,h4);
   char request[],reply[];string headers;
   int bytes=StringToCharArray(body,request,0,WHOLE_ARRAY,CP_UTF8);
   if(bytes<=1){Comment("XAU Pro | Empty request");return;}
   ArrayResize(request,bytes-1);
   ResetLastError();
   int code=WebRequest("POST",endpoint,"Content-Type: application/json\r\n",2500,request,reply,headers);
   string message=CharArrayToString(reply,0,WHOLE_ARRAY,CP_UTF8);
   if(code!=200){Comment("XAU Pro | Check local server, WebRequest URL and UTC offset. HTTP ",code," ",message);return;}
   string f[];int n=StringSplit(message,'\t',f);
   if(n==2 && f[0]=="WAIT"){Comment("XAU Pro | ",f[1]);return;}
   if(n!=12 || f[0]!="SIGNAL"){Comment("XAU Pro | Unexpected server response");return;}
   // Re-check the latest quote after the HTTP round trip.
   if(!SymbolInfoTick(_Symbol,q) || (long)TimeGMT()>=StringToInteger(f[11]) ||
      q.ask-q.bid>0.500001 || (f[2]=="BUY_STOP"?q.ask>=StringToDouble(f[3]):q.bid<=StringToDouble(f[3])))
   {Comment("XAU Pro | Quote moved; wait for next scan");return;}
   string text=_Symbol+" M5 "+f[2]+" | "+f[7]+" + "+f[8]+"\nEntry "+f[3]+" | SL "+f[4]+
      " | TP1 "+f[5]+" | TP2 "+f[6]+"\nHistorical wins (2024-25): "+f[9]+" ("+f[10]+")";
   long bar=StringToInteger(f[1]);
   if(lastAlertBar==bar){Comment(text);return;}
   const int saved=RecordSignal(f,q);
   if(saved<0){Comment("XAU Pro | Cannot save signal journal. Retrying.");return;}
   lastAlertBar=bar;
   Comment(text);
   if(saved==0)return;
   if(PopupAlerts)Alert(text);
   if(PushToMobile && !SendNotification(text))Print("Push failed: ",GetLastError());
}
