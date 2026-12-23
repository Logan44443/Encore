-- "Only me" now hides reviews, live show notes and song notes from friends too, the same way
-- it already hides rankings, shows and the watchlist. Before this, friends could read the text
-- straight from the database even though the app never showed it.
CREATE OR REPLACE FUNCTION private.can_view_reviews(owner uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  select auth.uid() is not null and (
    owner = auth.uid()
    or exists (
      select 1 from public.profiles p
      where p.id = owner
        and p.share_reviews
        and p.profile_visibility <> 'private'
        and private.are_friends(owner, auth.uid())
        and not private.blocked_either_way(owner, auth.uid())
    )
  );
$$;
