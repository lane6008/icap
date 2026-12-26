-- 0084_contact_verify_state：联系方式验证状态四态规范化（不增删表/列，不改列注释，兼容冻结的 DD V2.1 对账）。
-- 口径（2026-12-25 用户确认）：
--   1) 四态：unverified 未验证 / reachable 渠道可达 / valid 有效 / invalid 失效。
--      条目结构：{ status, method, verifiedAt, source, note, updatedBy, time }；未验证 verifiedAt 恒为 null。
--   2) S1 采集入库 / S2 三道关只记录初始未验证，不把「进库」当「验证」；granted 是许可状态，归为未验证而非已验证。
--   3) 历史字符串值规范化：verified → valid(method=legacy_import，无伪造验证时间)；pending/granted/unverified → unverified。
--      键 whatsapp 归并为 wa；有值但缺验证键的列补初始 unverified。脚本幂等（二次执行零变更）。
--   4) 同步编号配置快照计数（menu.ts 仍为 65 页 / 232 功能点，功能归属由 M2-01-06 迁至 M3-04-11）。

DO $$
DECLARE
  r RECORD;
  k TEXT;
  raw JSONB;
  item JSONB;
  st TEXT;
  meth TEXT;
  verified_at TEXT;
  src TEXT;
  note_txt TEXT;
  ts_txt TEXT;
  uid BIGINT;
  next_state JSONB;
  now_iso TEXT := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
BEGIN
  FOR r IN SELECT id, email, phone, whatsapp, COALESCE(verify_state, '{}'::jsonb) AS vs FROM contact LOOP
    next_state := '{}'::jsonb;
    FOREACH k IN ARRAY ARRAY['email', 'phone', 'wa'] LOOP
      raw := COALESCE(r.vs -> k, CASE WHEN k = 'wa' THEN r.vs -> 'whatsapp' ELSE NULL END);
      IF raw IS NULL AND NOT (
        (k = 'email' AND COALESCE(r.email, '') <> '') OR
        (k = 'phone' AND COALESCE(r.phone, '') <> '') OR
        (k = 'wa' AND COALESCE(r.whatsapp, '') <> '')
      ) THEN
        CONTINUE;
      END IF;

      IF raw IS NOT NULL AND jsonb_typeof(raw) = 'string' THEN
        CASE lower(trim(raw #>> '{}'))
          WHEN 'verified' THEN st := 'valid'; meth := 'legacy_import'; src := '历史数据'; note_txt := NULL;
          WHEN 'valid' THEN st := 'valid'; meth := 'legacy_import'; src := '历史数据'; note_txt := NULL;
          WHEN 'reachable' THEN st := 'reachable'; meth := 'legacy_import'; src := '历史数据'; note_txt := NULL;
          WHEN 'invalid' THEN st := 'invalid'; meth := 'legacy_import'; src := '历史数据'; note_txt := NULL;
          ELSE
            st := 'unverified'; meth := 'intake'; src := '历史数据';
            note_txt := CASE WHEN lower(trim(raw #>> '{}')) = 'granted' THEN '原记录 granted 为许可状态，非验证结论' ELSE NULL END;
        END CASE;
        verified_at := NULL; ts_txt := now_iso; uid := NULL;
      ELSIF raw IS NOT NULL AND jsonb_typeof(raw) = 'object' THEN
        st := CASE WHEN raw->>'status' IN ('unverified', 'reachable', 'valid', 'invalid') THEN raw->>'status'
                   WHEN lower(COALESCE(raw->>'status', '')) = 'verified' THEN 'valid'
                   ELSE 'unverified' END;
        meth := CASE WHEN raw->>'method' IN ('intake', 'delivery', 'reply', 'bounce', 'manual', 'legacy_import') THEN raw->>'method'
                     WHEN st = 'unverified' THEN 'intake' ELSE 'legacy_import' END;
        verified_at := CASE WHEN st = 'unverified' THEN NULL ELSE NULLIF(raw->>'verifiedAt', '') END;
        src := NULLIF(raw->>'source', '');
        note_txt := NULLIF(raw->>'note', '');
        ts_txt := COALESCE(NULLIF(raw->>'time', ''), verified_at, now_iso);
        uid := CASE WHEN jsonb_typeof(raw->'updatedBy') = 'number' THEN (raw->>'updatedBy')::bigint ELSE NULL END;
      ELSE
        st := 'unverified'; meth := 'intake'; verified_at := NULL; src := NULL; note_txt := NULL; ts_txt := now_iso; uid := NULL;
      END IF;

      item := jsonb_build_object(
        'status', st,
        'method', meth,
        'verifiedAt', verified_at,
        'source', src,
        'note', note_txt,
        'updatedBy', uid,
        'time', ts_txt
      );
      next_state := next_state || jsonb_build_object(k, item);
    END LOOP;

    IF next_state IS DISTINCT FROM r.vs THEN
      UPDATE contact SET verify_state = next_state WHERE id = r.id;
    END IF;
  END LOOP;
END $$;

UPDATE icap_setting
   SET value = jsonb_set(jsonb_set(value, '{l2_pages}', '65'::jsonb, true), '{l3_features}', '232'::jsonb, true),
       updated_at = now()
 WHERE key = 'module.numbering';
