-- Price-request objects are enquiries, not products available for checkout.
create or replace function public.reject_price_request_order_line()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if exists (
    select 1 from public.products
    where id = new.product_id
      and category = 'Objects'
      and raw ->> 'listingMode' = 'Price Request'
  ) then
    raise exception 'ITEM_UNAVAILABLE: PRICE_REQUEST';
  end if;
  return new;
end;
$$;

create trigger reject_price_request_order_line
before insert or update of product_id on public.order_lines
for each row execute function public.reject_price_request_order_line();

revoke all on function public.reject_price_request_order_line() from public, anon, authenticated;
grant execute on function public.reject_price_request_order_line() to service_role;
