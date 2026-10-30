/* subhub demo data — 取自真实数据库快照 */
window.SH = {
  nodes: [
    {n:"RU · 013a",cc:"RU",t:"trojan",d:949,sp:6.24,sc:45.9,un:"11110",pur:1,ip:"171.22.119.74",asn:"AS203273 NetCrafters OU",as:"1"},
    {n:"TR · 4225",cc:"TR",t:"vmess",d:1066,sp:3.27,sc:43.6,un:"11111",pur:1,ip:"185.226.94.199",asn:"AS205196 Big Core LLC",as:"1"},
    {n:"NL · 7c80",cc:"NL",t:"vless",d:1070,sp:5.97,sc:37.2,un:"11110",pur:.5,ip:"66.90.100.114",asn:"AS30058 FDCservers.net",as:"1"},
    {n:"DE · 148c",cc:"DE",t:"vless",d:1268,sp:5.5,sc:36.3,un:"11011",pur:1,ip:"45.12.220.18",asn:"AS213438 Flynet",as:"1"},
    {n:"US · 5316",cc:"US",t:"trojan",d:1266,sp:.71,sc:34.2,un:"10110",pur:.5,ip:"104.223.19.6",asn:"AS54290 Hostwinds",as:"1"},
    {n:"FI · e6ee",cc:"FI",t:"vless",d:1184,sp:5.07,sc:33.9,un:"11110",pur:1,ip:"185.218.4.11",asn:"AS208091 Hetzner",as:"1"},
    {n:"TR · ccc2",cc:"TR",t:"vless",d:1613,sp:2.62,sc:32.7,un:"01110",pur:1,ip:"185.126.9.44",asn:"AS204287 Green Floka",as:"1"},
    {n:"PL · b21b",cc:"PL",t:"vless",d:1410,sp:3.35,sc:29.8,un:"10110",pur:.5,ip:"91.211.4.92",asn:"AS198414 Artnet",as:"1"},
    {n:"US · 9515",cc:"US",t:"trojan",d:1614,sp:2.11,sc:29.7,un:"11010",pur:.5,ip:"192.210.4.77",asn:"AS36352 ColoCrossing",as:"1"},
    {n:"US · 6777",cc:"US",t:"trojan",d:1422,sp:.97,sc:27.9,un:"10000",pur:.5,ip:"162.244.5.19",asn:"AS22612 Namecheap",as:"1"},
    {n:"RU · bffb",cc:"RU",t:"hysteria2",d:1237,sp:6.48,sc:20.3,un:"11100",pur:.5,ip:"185.209.4.51",asn:"AS197068 QRATOR",as:"1"}
  ],
  funnel: [["原始",9547],["去重",4779],["TCP 存活",540],["真实可用",11]],
  runs: [
    {id:23,t:"14:26",raw:9547,uq:4779,tcp:540,li:11,dp:11,sc:33.8,tr:"手动"},
    {id:20,t:"13:10",raw:9547,uq:4300,tcp:139,li:2,dp:2,sc:42.6,tr:"定时"},
    {id:19,t:"10:10",raw:8773,uq:3883,tcp:117,li:1,dp:1,sc:52.3,tr:"定时"},
    {id:18,t:"06:19",raw:9399,uq:4159,tcp:154,li:7,dp:7,sc:46.2,tr:"定时"},
    {id:17,t:"03:19",raw:9084,uq:4009,tcp:162,li:4,dp:4,sc:35.4,tr:"定时"},
    {id:16,t:"02:02",raw:9180,uq:4064,tcp:152,li:3,dp:3,sc:41.2,tr:"手动"}
  ],
  alerts: [
    {lv:"c",tx:"平均延迟 1282ms 超过阈值",mt:"14:27"},
    {lv:"c",tx:"可用节点仅 11 个（阈值 20）",mt:"14:27"},
    {lv:"w",tx:"来源连续失败 2 轮：hope_net",mt:"10:12"},
    {lv:"w",tx:"可用节点仅 2 个（阈值 20）",mt:"13:11"}
  ],
  srcs: [
    {n:"aifenxiang2020",c:280,run:14,ok:10},{n:"FreeV2rayCom",c:256,run:14,ok:10},
    {n:"allv2ray",c:47,run:14,ok:12},{n:"ShadowsocksM",c:39,run:14,ok:13},
    {n:"aliyosgraphy",c:6,run:14,ok:10},{n:"bpjzx2",c:0,run:14,ok:9},
    {n:"hope_net",c:0,run:14,ok:8},{n:"proxy_mtm",c:0,run:14,ok:9}
  ],
  series: [
    {h:"10-29 06",ok:1,n:120},{h:"10-29 12",ok:1,n:130},{h:"10-29 18",ok:2,n:140},
    {h:"10-30 00",ok:3,n:150},{h:"10-30 03",ok:4,n:160},{h:"10-30 06",ok:7,n:154},
    {h:"10-30 10",ok:1,n:117},{h:"10-30 13",ok:2,n:139},{h:"10-30 14",ok:11,n:540}
  ],
  kpi: {alive:11,total:32,fav:18,dead:21,blocked:0,delay:1282,score:33.8,health:34.2,alerts:4,runs:23}
};
window.GR = s => s>=85?"S":s>=70?"A":s>=55?"B":s>=40?"C":"D";
