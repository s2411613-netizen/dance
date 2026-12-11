/**
 * 電気通信大学競技ダンス研究部 公式Webサイト CMS API (Google Apps Script)
 *
 * 対応タブ構成:
 * - 「大会結果」または「大会結果_YYYY」（例: 大会結果_2026, 大会結果_2027 ...）の全タブを自動読み込み
 *   ※ 新しい大会はタブの一番下の空き行に追記するだけでOK（開催日の新しい順に自動ソートされます）
 * - 「写真管理」
 * - 「information管理」
 * - 「新歓動画」
 * - 「リンク・基本設定」
 * - 「活動日程」
 * - 「よくある質問」
 */

function doGet(e) {
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var payload = {
      status: "success",
      updatedAt: new Date().toISOString(),
      results: loadResults_(ss),
      images: loadImages_(ss),
      information: loadInformation_(ss),
      videos: loadVideos_(ss),
      settings: loadSettings_(ss),
      schedule: loadSchedule_(ss),
      faq: loadFaq_(ss)
    };
    return ContentService.createTextOutput(JSON.stringify(payload))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({
      status: "error",
      message: String(err)
    })).setMimeType(ContentService.MimeType.JSON);
  }
}

/**
 * 「大会結果」または「大会結果_」で始まる全シートから年度別大会結果を収集
 */
function loadResults_(ss) {
  var resultsByYear = {};
  var sheets = ss.getSheets();

  for (var s = 0; s < sheets.length; s++) {
    var sheet = sheets[s];
    var sheetName = sheet.getName();

    // 対象シート: 「大会結果」または「大会結果_xxxx」（例: 大会結果_2026, 大会結果_2027）
    // ※ 「バックアップ」「保管」「old」等を含む退避シートは除外
    if (sheetName !== "大会結果" && sheetName.indexOf("大会結果_") !== 0) {
      continue;
    }
    if (/保管|backup|old|archive/i.test(sheetName)) {
      continue;
    }

    var sheetYearMatch = sheetName.match(/(\d{4})/);
    var fallbackYear = sheetYearMatch ? sheetYearMatch[1] : "";

    var values = sheet.getDataRange().getValues();
    if (values.length <= 1) continue;

    // 同じ年度・大会名をまとめるマップ（シート内）
    var tourneyMap = {};
    var lastYear = fallbackYear;
    var lastTourneyName = "";

    for (var i = 1; i < values.length; i++) {
      var row = values[i];
      // 完全空行はスキップ
      if (isRowEmpty_(row)) continue;

      var yearStr = fallbackYear || formatCellText_(row[0]) || lastYear;
      if (!yearStr) continue;
      yearStr = toHalfWidthDigits_(yearStr).replace(/[^0-9]/g, "");
      if (!yearStr) continue;

      var name = formatCellText_(row[1]);
      if (!name) name = lastTourneyName;
      if (!name || name === "おお") continue; // テスト行除外

      lastYear = yearStr;
      lastTourneyName = name;

      var dateStr = formatDateCell_(row[2]);
      var place = formatCellText_(row[3]);
      var teamRank = formatCellText_(row[4]);

      // 列構造:
      // 標準(11列): A:年度, B:大会名, C:開催日, D:開催場所, E:団体の部, F:FMの部, G:部門, H:種目, I:カップル, J:成績, K:動画URL
      // 既存の1列ズレ行（F列に「個人の部 ...」が入っている行）にも自動対応
      var fVal = formatCellText_(row[5]);
      var gVal = formatCellText_(row[6]);
      var hVal = formatCellText_(row[7]);
      var iVal = formatCellText_(row[8]);
      var jVal = formatCellText_(row[9]);
      var kVal = formatCellText_(row[10]);

      var fmRank = "";
      var sectionTitle = "";
      var item = "";
      var couple = "";
      var rank = "";
      var videoUrl = "";

      if (fVal.indexOf("個人の部") === 0 && !jVal) {
        // 1列左にずれた行の自動救済
        fmRank = "";
        sectionTitle = fVal;
        item = gVal;
        couple = hVal;
        rank = iVal;
        videoUrl = jVal || kVal;
      } else {
        fmRank = fVal;
        sectionTitle = gVal;
        item = hVal;
        couple = iVal;
        rank = jVal;
        videoUrl = kVal;
      }

      if (!resultsByYear[yearStr]) {
        resultsByYear[yearStr] = [];
      }

      var mapKey = yearStr + "::" + name;
      var tourney = tourneyMap[mapKey];
      if (!tourney) {
        // 別シートに同名大会がある場合も含めて探す
        for (var k = 0; k < resultsByYear[yearStr].length; k++) {
          if (resultsByYear[yearStr][k].name === name) {
            tourney = resultsByYear[yearStr][k];
            break;
          }
        }
      }
      if (!tourney) {
        tourney = {
          name: name,
          date: dateStr,
          place: place,
          teamRank: teamRank,
          fmRank: fmRank,
          videoUrl: videoUrl,
          sections: []
        };
        resultsByYear[yearStr].push(tourney);
        tourneyMap[mapKey] = tourney;
      } else {
        if (!tourney.date && dateStr) tourney.date = dateStr;
        if (!tourney.place && place) tourney.place = place;
        if (!tourney.teamRank && teamRank) tourney.teamRank = teamRank;
        if (!tourney.fmRank && fmRank) tourney.fmRank = fmRank;
        if (!tourney.videoUrl && videoUrl) tourney.videoUrl = videoUrl;
      }

      if (sectionTitle && sectionTitle !== "００" && (item || couple || rank)) {
        var sec = null;
        for (var m = 0; m < tourney.sections.length; m++) {
          if (tourney.sections[m].subtitle === sectionTitle) {
            sec = tourney.sections[m];
            break;
          }
        }
        if (!sec) {
          sec = { subtitle: sectionTitle, rows: [] };
          tourney.sections.push(sec);
        }
        sec.rows.push({
          item: item,
          couple: couple,
          rank: rank
        });
      }
    }
  }

  // 各年度内で開催日の降順（新しい大会が上）に自動ソート
  var years = Object.keys(resultsByYear);
  for (var y = 0; y < years.length; y++) {
    var yr = years[y];
    resultsByYear[yr] = sortByDateDesc_(resultsByYear[yr]);
  }

  return resultsByYear;
}

/**
 * 「写真管理」シートを読み込み、Google Drive共有リンクを直接表示URLに変換
 */
function loadImages_(ss) {
  var sheet = ss.getSheetByName("写真管理");
  var images = {};
  if (!sheet) return images;

  var values = sheet.getDataRange().getValues();
  for (var i = 1; i < values.length; i++) {
    var key = formatCellText_(values[i][0]);
    var rawUrl = formatCellText_(values[i][2]);
    var alt = formatCellText_(values[i][3]);
    var caption = formatCellText_(values[i][4]);
    if (!key || !rawUrl) continue;

    images[key] = {
      url: convertDriveUrl_(rawUrl),
      alt: alt,
      caption: caption
    };
  }
  return images;
}

/**
 * 「information管理」シートを読み込み（公開フラグTRUEのみ・日付降順）
 */
function loadInformation_(ss) {
  var sheet = ss.getSheetByName("information管理");
  var list = [];
  if (!sheet) return list;

  var values = sheet.getDataRange().getValues();
  for (var i = 1; i < values.length; i++) {
    var dateStr = formatDateCell_(values[i][0]);
    var title = formatCellText_(values[i][1]);
    var url = formatCellText_(values[i][2]);
    var isPublic = isTrueFlag_(values[i][3]);
    if (!isPublic || !title) continue;

    list.push({
      date: dateStr,
      title: title,
      url: url
    });
  }
  return sortByDateDesc_(list);
}

/**
 * 「新歓動画」シートを読み込み（公開フラグTRUEのみ・表示順昇順）
 */
function loadVideos_(ss) {
  var sheet = ss.getSheetByName("新歓動画");
  var list = [];
  if (!sheet) return list;

  var values = sheet.getDataRange().getValues();
  for (var i = 1; i < values.length; i++) {
    var orderNum = Number(values[i][0]) || (i);
    var title = formatCellText_(values[i][1]);
    var url = formatCellText_(values[i][2]);
    var detail = formatCellText_(values[i][3]);
    var isPublic = isTrueFlag_(values[i][4]);
    if (!isPublic || !url) continue;

    list.push({
      order: orderNum,
      title: title,
      url: url,
      detail: detail
    });
  }

  list.sort(function (a, b) {
    return a.order - b.order;
  });
  return list;
}

/**
 * 「リンク・基本設定」シートを読み込み（設定ID -> 設定値のマップ）
 */
function loadSettings_(ss) {
  var sheet = ss.getSheetByName("リンク・基本設定");
  var settings = {};
  if (!sheet) return settings;

  var values = sheet.getDataRange().getValues();
  for (var i = 1; i < values.length; i++) {
    var key = formatCellText_(values[i][0]);
    var val = formatCellText_(values[i][2]);
    if (!key || !val) continue;
    settings[key] = val;
  }
  return settings;
}

/**
 * 「活動日程」シートを読み込み（曜日・内容の配列）
 */
function loadSchedule_(ss) {
  var sheet = ss.getSheetByName("活動日程");
  var list = [];
  if (!sheet) return list;

  var values = sheet.getDataRange().getValues();
  for (var i = 1; i < values.length; i++) {
    var day = formatCellText_(values[i][0]);
    var content = formatCellText_(values[i][1]);
    if (!day && !content) continue;
    list.push({
      day: day,
      content: content
    });
  }
  return list;
}

/**
 * 「よくある質問」シートを読み込み（公開フラグTRUEのみ・表示順昇順）
 */
function loadFaq_(ss) {
  var sheet = ss.getSheetByName("よくある質問");
  var list = [];
  if (!sheet) return list;

  var values = sheet.getDataRange().getValues();
  for (var i = 1; i < values.length; i++) {
    var orderNum = Number(values[i][0]) || i;
    var q = formatCellText_(values[i][1]);
    var a = formatCellText_(values[i][2]);
    var isPublic = isTrueFlag_(values[i][3]);
    if (!isPublic || !q) continue;
    list.push({
      order: orderNum,
      q: q,
      a: a
    });
  }

  list.sort(function (a, b) {
    return a.order - b.order;
  });
  return list;
}

/* ================= ヘルパー関数 ================= */

function isRowEmpty_(row) {
  for (var i = 0; i < row.length; i++) {
    if (row[i] !== "" && row[i] !== null && row[i] !== undefined) {
      if (String(row[i]).trim() !== "") return false;
    }
  }
  return true;
}

function formatCellText_(val) {
  if (val === null || val === undefined) return "";
  return String(val).trim();
}

function toHalfWidthDigits_(str) {
  return String(str).replace(/[０-９]/g, function (s) {
    return String.fromCharCode(s.charCodeAt(0) - 0xFEE0);
  });
}

function formatDateCell_(val) {
  if (val === null || val === undefined || val === "") return "";
  if (Object.prototype.toString.call(val) === "[object Date]" && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, "Asia/Tokyo", "yyyy/M/d");
  }
  return String(val).trim();
}

function parseDateTimestamp_(dateStr) {
  if (!dateStr) return -Infinity;
  var norm = toHalfWidthDigits_(dateStr).replace(/[／－‐−]/g, "/").trim();
  var m = norm.match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
  if (!m) return -Infinity;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function sortByDateDesc_(items) {
  return items
    .map(function (item, idx) {
      return { item: item, idx: idx, ts: parseDateTimestamp_(item.date) };
    })
    .sort(function (a, b) {
      if (b.ts !== a.ts) return b.ts - a.ts;
      return a.idx - b.idx;
    })
    .map(function (x) {
      return x.item;
    });
}

function isTrueFlag_(val) {
  if (val === true) return true;
  if (typeof val === "string") {
    var s = val.trim().toUpperCase();
    return s === "TRUE" || s === "1" || s === "YES" || s === "公開";
  }
  return false;
}

function convertDriveUrl_(url) {
  if (!url) return "";
  var m = url.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) || url.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (m && m[1]) {
    return "https://drive.google.com/thumbnail?id=" + m[1] + "&sz=w1600";
  }
  return url;
}
