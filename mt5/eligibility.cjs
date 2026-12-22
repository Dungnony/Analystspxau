"use strict";
const history=require("./pa-smc-history.json");
// Pool all PA patterns of the same direction; each closed training trade counts once.
function reference(side){
  const rows=Object.entries(history.groups).filter(([name])=>name.startsWith(side+" "));
  const sum=key=>rows.reduce((n,[,r])=>n+r[key],0);
  const n=sum("n"),wins=sum("wins");
  return {n,wins,rate:n?100*wins/n:0,netR:sum("netR")};
}
function qualifies(ref,minRate){return ref.n>=30 && ref.rate>=minRate && ref.netR>0;}
module.exports={reference,qualifies};
