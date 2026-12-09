-- 0066 (owner, Dec 8 2026 AZ: "Just fix the equipment names."):
-- Label-only fix for the 4 Charlotte laundry budget lines and the laundry fee source.
-- 0036 shipped the right dollar amounts ($10,154 / $1,676 / $2,560 / $2,000 = $16,390)
-- but the labels named a KioSoft reader, 240V drops and an epoxy floor instead of the
-- plan the owner chose on Nov 27 (2 Speed Queen SV6001WG gas stacks + CK043 coin kits,
-- 4 Nayax VPOS Touch readers, MC100 bill changer, plumbing/gas/vent/install).
-- No amounts, dates, groups or math change. Exact old strings are replaced wherever
-- they were copied (deal plan, model base, saved offer summaries/guides).
begin;

do $$
declare
  v_pairs text[][] := array[
    array['Two Speed Queen stacked washer/dryer units (deliver, install, 5-yr parts/labor)',
          'Laundry: 2 Speed Queen SV6001WG gas stacks + coin kits'],
    array['KioSoft Ultra V2 card readers (2) + Ethernet hub + kiosk setup',
          'Laundry: 4 tap/card readers (Nayax VPOS Touch)'],
    array['240V electrical drops, plumbing tie-ins, 4-inch galvanized venting',
          'Laundry: bill changer ($1-$20 bills to quarters)'],
    array['Cleanout, epoxy floor, LED light, folding table in basement laundry room',
          'Laundry: plumbing, gas, vent, install'],
    array['4% card processing on 60% card share + $40/mo KioSoft software',
          '4% card processing on 60% card share + Nayax $9.99/reader/mo x 4 readers']
  ];
  v_src jsonb := jsonb_build_object(
    '10154', 'Speed Queen SV6001WG ~$4,799 + 2 CK043 coin kits ~$139 each, per stack (web price Nov 27 2026; dealer quote pending)',
    '1676',  'Nayax VPOS Touch $399 + $20 activation, x 4 (web price Nov 27 2026)',
    '2560',  'MC100 bill changer ~$2,560 (web price Nov 27 2026)',
    '2000',  'Owner figure Nov 27 2026: existing spot + one new spot, 3rd rough-in if it fits'
  );
  v_raw text;
  v_plan jsonb;
  v_costs jsonb := '[]'::jsonb;
  v_item jsonb;
  r record;
  i int;
  v_sql text;
  v_where text;
begin
  -- 1) Deal plan costs: set label + source structurally on the 4 laundry lines.
  select s.value into v_raw from public.commercial_settings s where s.key = 'deal_plan:charlotte' limit 1;
  if v_raw is not null and btrim(v_raw) <> '' then
    begin v_plan := v_raw::jsonb; exception when others then v_plan := null; end;
  end if;
  if v_plan is not null and jsonb_typeof(v_plan->'costs') = 'array' then
    for v_item in select value from jsonb_array_elements(v_plan->'costs') loop
      if lower(coalesce(v_item->>'group', '')) = 'laundry' then
        for i in 1 .. array_length(v_pairs, 1) loop
          if v_item->>'label' = v_pairs[i][1] then
            v_item := v_item || jsonb_build_object('label', v_pairs[i][2]);
            if v_src ? (round((v_item->>'cost')::numeric))::text then
              v_item := v_item || jsonb_build_object('source', v_src->>((round((v_item->>'cost')::numeric))::text));
            end if;
          end if;
        end loop;
      end if;
      v_costs := v_costs || jsonb_build_array(v_item);
    end loop;
    v_plan := jsonb_set(v_plan, '{costs}', v_costs, true);
    update public.commercial_settings set value = v_plan::text where key = 'deal_plan:charlotte';
  end if;

  -- 2) Every other copy: exact-string replace in public text/jsonb columns that contain an old string.
  for r in
    select c.table_name, c.column_name, c.data_type
    from information_schema.columns c
    join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
    where c.table_schema = 'public' and t.table_type = 'BASE TABLE'
      and c.data_type in ('text', 'jsonb', 'character varying')
  loop
    v_sql := format('%I::text', r.column_name);
    v_where := '';
    for i in 1 .. array_length(v_pairs, 1) loop
      v_sql := format('replace(%s, %L, %L)', v_sql, v_pairs[i][1], v_pairs[i][2]);
      v_where := v_where || case when i > 1 then ' or ' else '' end || format('%I::text like %L', r.column_name, '%' || v_pairs[i][1] || '%');
    end loop;
    if r.data_type = 'jsonb' then
      v_sql := '(' || v_sql || ')::jsonb';
    end if;
    execute format('update public.%I set %I = %s where %s', r.table_name, r.column_name, v_sql, v_where);
  end loop;
end
$$;

notify pgrst, 'reload schema';
commit;
