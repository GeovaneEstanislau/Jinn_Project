-- Jinn contact form: public submissions only, with no public read access.
-- Apply in the Supabase SQL Editor after confirming the project and table target.
-- Migrates the existing frontend column names without losing submitted rows.

BEGIN;

CREATE TABLE IF NOT EXISTS public.jinn_messages (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL,
    contact text NOT NULL DEFAULT '',
    content text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'jinn_messages'
          AND column_name = 'sender_name'
    ) AND NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'jinn_messages'
          AND column_name = 'name'
    ) THEN
        ALTER TABLE public.jinn_messages RENAME COLUMN sender_name TO name;
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'jinn_messages'
          AND column_name = 'sender_contact'
    ) AND NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'jinn_messages'
          AND column_name = 'contact'
    ) THEN
        ALTER TABLE public.jinn_messages RENAME COLUMN sender_contact TO contact;
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'jinn_messages'
          AND column_name = 'message_content'
    ) AND NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'jinn_messages'
          AND column_name = 'content'
    ) THEN
        ALTER TABLE public.jinn_messages RENAME COLUMN message_content TO content;
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'jinn_messages'
          AND column_name IN ('sender_name', 'sender_contact', 'message_content')
    ) THEN
        RAISE EXCEPTION 'jinn_messages has mixed legacy and current column names; resolve the schema before applying RLS';
    END IF;
END;
$$;

ALTER TABLE public.jinn_messages
    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.jinn_messages
    FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'public.jinn_messages'::regclass
          AND conname = 'jinn_messages_name_length_check'
    ) THEN
        ALTER TABLE public.jinn_messages
            ADD CONSTRAINT jinn_messages_name_length_check
            CHECK (char_length(btrim(name)) BETWEEN 1 AND 120);
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'public.jinn_messages'::regclass
          AND conname = 'jinn_messages_contact_length_check'
    ) THEN
        ALTER TABLE public.jinn_messages
            ADD CONSTRAINT jinn_messages_contact_length_check
            CHECK (char_length(contact) <= 180);
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'public.jinn_messages'::regclass
          AND conname = 'jinn_messages_content_length_check'
    ) THEN
        ALTER TABLE public.jinn_messages
            ADD CONSTRAINT jinn_messages_content_length_check
            CHECK (char_length(btrim(content)) BETWEEN 1 AND 2000);
    END IF;
END;
$$;

-- Remove any older permissive policies before installing the sole public policy.
DO $$
DECLARE
    existing_policy record;
BEGIN
    FOR existing_policy IN
        SELECT policyname
        FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'jinn_messages'
    LOOP
        EXECUTE format(
            'DROP POLICY %I ON public.jinn_messages',
            existing_policy.policyname
        );
    END LOOP;
END;
$$;

REVOKE ALL PRIVILEGES ON TABLE public.jinn_messages FROM PUBLIC, anon, authenticated;

-- The role may submit only these three data columns. It cannot provide id,
-- created_at, or arbitrary internal metadata; those values use database defaults.
GRANT INSERT (name, contact, content)
    ON TABLE public.jinn_messages TO anon;

CREATE POLICY jinn_messages_anon_insert
    ON public.jinn_messages
    FOR INSERT
    TO anon
    WITH CHECK (
        char_length(btrim(name)) BETWEEN 1 AND 120
        AND char_length(contact) <= 180
        AND char_length(btrim(content)) BETWEEN 1 AND 2000
    );

COMMIT;
