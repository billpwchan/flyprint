# 每一天的天空

[English](README.md)

2023 年 2 月 17 日以来的任何一天，还有 2019 到 2021 年，天上飞过哪些客机：每一班几点离地、几点着地，是哪架飞机，走的哪条路。范围是全世界，只要 [adsb.lol](https://adsb.lol) 的志愿者听得到。每天早上添上前一天。

![一天里全世界的航班](../docs/assets/sky-day.webp)

## 查一班

有 Python 3.9 以上就行。

```bash
git clone --depth 1 https://github.com/billpwchan/flyprint && cd flyprint/sky

python3 find.py LH454 2026-12-24                       # 查一班；日期按起飞机场当地算
python3 find.py LH454 2026-12-24 --path lh454.geojson  # 顺便存下航迹；也可以存成 .kml 或 .csv
python3 find.py FRA-SFO 2026-12-24                     # 两座机场之间当天的每一班
```

GeoJSON 拖进 [geojson.io](https://geojson.io) 就能看，KML 用 Google Earth 打开。按航班号查不到，就按航线查：很多欧洲航司飞的时候用字母呼号，BA117 在天上可能叫 `SHT4K`。

中国内地的接收机很少，内地的航班大多查不到，或者只有一头。

## 它怎么做到的

adsb.lol 公开接收机听到的每一架飞机，一天一到四个 GB。[`day.py`](day.py) 把一天通读一遍，只留一份约 2 MB 的目录：

```
https://github.com/billpwchan/flyprint/releases/download/sky/2026/2026-12-24.sky
```

目录写着每座机场当天起降了哪些航班、几点，以及每架飞机那天的记录在档案的哪个位置。所以任何一班的航迹，只要按位置取几 KB，不必下载一整天。

同一批文件每天早上还会算出每个航班号这几周通常几点飞、几点到、星期几飞、用什么飞机：[`times.py`](times.py)，结果在 `https://github.com/billpwchan/flyprint/releases/download/sky/times/times.json.gz`。

2019 到 2021 年的由 [`month.py`](month.py) 从 [OpenSky Network 的航班清单](https://doi.org/10.5281/zenodo.5815448)整理而成（CC BY 4.0），只有时刻和机型，没有航迹和注册号。2022 年没有公开的来源。

美国（1987 年 10 月起的国内航班）和巴西（2000 年起）把每一班的计划时刻、离开和到达登机门的时刻、取消和备降都公开出来，美国 1995 年起还有轮子时刻和注册号。[`records.py`](records.py) 把它们按月整理成小文件：`https://github.com/billpwchan/flyprint/releases/download/sky/records/us-2016-07.sky`。来源是[美国运输统计局](https://www.transtats.bts.gov/)（公有领域）和[巴西民航局 ANAC](https://www.gov.br/anac/pt-br/acesso-a-informacao/dados-abertos)（开放数据，注明来源即可使用）。

文件格式、误差和许可见[英文说明](README.md#how-it-works)。用到这些数据时，请写明来自 adsb.lol（ODbL 1.0）；通常的时刻里还有香港国际机场公布的航班时刻（[DATA.GOV.HK](https://data.gov.hk/tc-data/dataset/aahk-team1-flight-info)）。
