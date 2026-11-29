create or replace function public.capture_web3_wallet_identity()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_wallet text;
  v_chain text;
begin
  if new.provider not in ('web3', 'solana') then
    return new;
  end if;

  v_chain := coalesce(new.identity_data ->> 'chain', split_part(new.provider_id, ':', 2));
  if new.provider = 'web3' and v_chain <> 'solana' then
    return new;
  end if;

  v_wallet := coalesce(
    case
      when new.identity_data ->> 'address' ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'
      then new.identity_data ->> 'address'
    end,
    case
      when new.provider_id ~ '^web3:solana:[1-9A-HJ-NP-Za-km-z]{32,44}$'
      then split_part(new.provider_id, ':', 3)
    end,
    case
      when new.identity_data ->> 'sub' ~ '^web3:solana:[1-9A-HJ-NP-Za-km-z]{32,44}$'
      then split_part(new.identity_data ->> 'sub', ':', 3)
    end,
    case
      when new.provider_id ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'
      then new.provider_id
    end,
    case
      when new.identity_data ->> 'sub' ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'
      then new.identity_data ->> 'sub'
    end
  );
  if v_wallet is null then
    return new;
  end if;

  insert into public.wallet_profiles (user_id, wallet_address)
  values (new.user_id, v_wallet)
  on conflict (user_id) do update
    set wallet_address = excluded.wallet_address;

  return new;
end;
$$;

insert into public.wallet_profiles (user_id, wallet_address)
select i.user_id, candidates.wallet_address
from auth.identities i
cross join lateral (
  select coalesce(
    case
      when i.identity_data ->> 'address' ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'
      then i.identity_data ->> 'address'
    end,
    case
      when i.provider_id ~ '^web3:solana:[1-9A-HJ-NP-Za-km-z]{32,44}$'
      then split_part(i.provider_id, ':', 3)
    end,
    case
      when i.identity_data ->> 'sub' ~ '^web3:solana:[1-9A-HJ-NP-Za-km-z]{32,44}$'
      then split_part(i.identity_data ->> 'sub', ':', 3)
    end,
    case
      when i.provider_id ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'
      then i.provider_id
    end,
    case
      when i.identity_data ->> 'sub' ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'
      then i.identity_data ->> 'sub'
    end
  ) as wallet_address
) candidates
where i.provider in ('web3', 'solana')
  and (
    i.provider = 'solana'
    or coalesce(i.identity_data ->> 'chain', split_part(i.provider_id, ':', 2)) = 'solana'
  )
  and candidates.wallet_address is not null
on conflict (user_id) do update
  set wallet_address = excluded.wallet_address;
