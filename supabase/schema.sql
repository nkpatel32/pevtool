-- Run this in your Supabase SQL Editor (https://supabase.com/dashboard -> SQL Editor)

-- 1. Create presets table
create table if not exists public.presets (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  include_photos boolean not null default true,
  crop_config jsonb not null default '{}'::jsonb,
  composer_config jsonb not null default '{}'::jsonb,
  thumbnail_url text,
  created_at timestamptz not null default now()
);

-- Enable Row Level Security with public access policies (for single-user/demo studio)
-- If you add Supabase Auth later, scope these policies to auth.uid() = user_id.
alter table public.presets enable row level security;

create policy "Allow public read presets"
  on public.presets for select
  using (true);

create policy "Allow public insert presets"
  on public.presets for insert
  with check (true);

create policy "Allow public delete presets"
  on public.presets for delete
  using (true);

-- 2. Create public storage bucket for cropped photos, backgrounds, and cutouts
insert into storage.buckets (id, name, public)
values ('pev-assets', 'pev-assets', true)
on conflict (id) do nothing;

create policy "Allow public read pev-assets"
  on storage.objects for select
  using (bucket_id = 'pev-assets');

create policy "Allow public upload pev-assets"
  on storage.objects for insert
  with check (bucket_id = 'pev-assets');

create policy "Allow public delete pev-assets"
  on storage.objects for delete
  using (bucket_id = 'pev-assets');
