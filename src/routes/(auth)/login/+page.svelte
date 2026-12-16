<script lang="ts">
	import { LinkRequest, PasskeyLogin } from '@bztes/vibes-pwdless/client';
	import { Fingerprint, Mail, MailCheck } from '@lucide/svelte';
	import { page } from '$app/state';
	import {
		finishPasskeyLogin,
		requestLoginLink,
		startPasskeyLogin
	} from '#lib/remote/auth.remote.js';
	import Alert from '#lib/components/ui/Alert.svelte';
	import Button from '#lib/components/ui/Button.svelte';
	import Field from '#lib/components/ui/Field.svelte';
	import Input from '#lib/components/ui/Input.svelte';

	const to = $derived(page.url.searchParams.get('to') ?? '');
	// autofill: passkeys offered in the email field's suggestions
	const passkey = new PasskeyLogin(
		{ startPasskeyLogin, finishPasskeyLogin },
		{ to: () => to, autofill: true }
	);
	/** how the last link went out; shows the "check your inbox" note */
	const link = new LinkRequest(requestLoginLink);
</script>

<svelte:head><title>Sign in · Hamn</title></svelte:head>

{#if link.sent}
	<div class="grid justify-items-center gap-3 text-center">
		<MailCheck class="size-8 text-emerald-500" />
		<h1 class="text-lg font-semibold">Check your inbox</h1>
		<p class="text-sm text-zinc-500">
			{#if link.sent === 'email'}
				If the account exists, a sign-in link is on its way. It works once and expires in 15
				minutes.
			{:else}
				No email could be sent (is an email server set up?). If the account exists, the sign-in link
				is in Hamn's server log, e.g.
				<code class="text-xs">docker logs hamn</code>.
			{/if}
		</p>
		<Button variant="ghost" size="sm" onclick={link.reset}>Back</Button>
	</div>
{:else}
	<h1 class="text-lg font-semibold">Welcome back</h1>
	<p class="mt-1 mb-6 text-sm text-zinc-500">Sign in to manage your containers.</p>

	<form {...requestLoginLink} class="grid gap-4">
		{#if to}<input {...requestLoginLink.fields.to.as('hidden', to)} />{/if}
		<Field label="Email" issues={requestLoginLink.fields.username.issues()}>
			<Input
				{...requestLoginLink.fields.username.as('email')}
				autocomplete="username webauthn"
				required
			/>
		</Field>
		{#each requestLoginLink.fields
			.allIssues()
			?.filter((i) => !i.path?.length) ?? [] as issue (issue.message)}
			<Alert tone="danger" size="sm">{issue.message}</Alert>
		{/each}
		<Button
			type="submit"
			variant="primary"
			class="mt-2 w-full"
			loading={!!requestLoginLink.pending}
		>
			<Mail /> Email me a sign-in link
		</Button>
	</form>

	{#if passkey.supported}
		<div class="mt-3 grid gap-3">
			{#if passkey.error}<Alert tone="danger" size="sm">{passkey.error}</Alert>{/if}
			<Button class="w-full" disabled={passkey.pending} onclick={passkey.login}>
				<Fingerprint /> Sign in with a passkey
			</Button>
		</div>
	{/if}
{/if}
