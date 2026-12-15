<script lang="ts">
	import { onMount } from 'svelte';
	import {
		browserSupportsWebAuthn,
		browserSupportsWebAuthnAutofill,
		sendSignal,
		startAuthentication
	} from '@simplewebauthn/browser';
	import { Fingerprint, Mail, MailCheck } from '@lucide/svelte';
	import { page } from '$app/state';
	import { requestLoginLink } from '#lib/remote/auth.remote.js';
	import { finishPasskeyLogin, startPasskeyLogin } from '#lib/remote/passkey.remote.js';
	import { passkeyError } from '#lib/passkey.js';
	import Alert from '#lib/components/ui/Alert.svelte';
	import Button from '#lib/components/ui/Button.svelte';
	import Field from '#lib/components/ui/Field.svelte';
	import Input from '#lib/components/ui/Input.svelte';

	const to = $derived(page.url.searchParams.get('to') ?? '');
	/** how the last link went out; shows the "check your inbox" note */
	let sent = $state<'email' | 'log' | null>(null);

	// --- passkeys ---
	let passkeysSupported = $state(false);
	let passkeyBusy = $state(false);
	let passkeyMessage = $state('');

	/**
	 * Signs in with a passkey. `autofill` waits quietly for one to be picked in the
	 * email field's suggestions; the button opens the browser's passkey dialog.
	 */
	async function passkeyLogin(autofill = false) {
		passkeyMessage = '';
		if (!autofill) passkeyBusy = true;
		let credentialID: string | undefined;
		try {
			const optionsJSON = await startPasskeyLogin();
			const response = await startAuthentication({ optionsJSON, useBrowserAutofill: autofill });
			credentialID = response.id;
			passkeyBusy = true;
			const { location } = await finishPasskeyLogin({ response, to: to || undefined });
			window.location.assign(location);
		} catch (e) {
			// an autofill request is cancelled whenever the button starts another one
			const message = passkeyError(e);
			if (message === 'unknown-passkey' && credentialID) {
				// removed here, but still saved on the device: let the device forget it
				void sendSignal({
					signalName: 'unknownCredential',
					rpID: window.location.hostname,
					credentialID
				}).catch(() => {});
				passkeyMessage = 'This passkey was removed from your account. Use a sign-in link.';
			} else if (message) passkeyMessage = message;
			passkeyBusy = false;
		}
	}

	onMount(() => {
		passkeysSupported = browserSupportsWebAuthn();
		// the browser's passkey suggestions in the email field
		void browserSupportsWebAuthnAutofill().then((ok) => {
			if (ok) void passkeyLogin(true);
		});
	});
</script>

<svelte:head><title>Sign in · Hamn</title></svelte:head>

{#if sent}
	<div class="grid justify-items-center gap-3 text-center">
		<MailCheck class="size-8 text-emerald-500" />
		<h1 class="text-lg font-semibold">Check your inbox</h1>
		<p class="text-sm text-zinc-500">
			{#if sent === 'email'}
				If the account exists, a sign-in link is on its way. It works once and expires in 15
				minutes.
			{:else}
				No email could be sent (is an email server set up?). If the account exists, the sign-in link
				is in Hamn's server log, e.g.
				<code class="text-xs">docker logs hamn</code>.
			{/if}
		</p>
		<Button variant="ghost" size="sm" onclick={() => (sent = null)}>Back</Button>
	</div>
{:else}
	<h1 class="text-lg font-semibold">Welcome back</h1>
	<p class="mt-1 mb-6 text-sm text-zinc-500">Sign in to manage your containers.</p>

	<form
		{...requestLoginLink.enhance(async ({ submit }) => {
			if (await submit()) sent = requestLoginLink.result?.via ?? null;
		})}
		class="grid gap-4"
	>
		{#if to}<input {...requestLoginLink.fields.to.as('hidden', to)} />{/if}
		<Field label="Email" issues={requestLoginLink.fields.email.issues()}>
			<Input
				{...requestLoginLink.fields.email.as('email')}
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

	{#if passkeysSupported}
		<div class="mt-3 grid gap-3">
			{#if passkeyMessage}<Alert tone="danger" size="sm">{passkeyMessage}</Alert>{/if}
			<Button class="w-full" disabled={passkeyBusy} onclick={() => passkeyLogin()}>
				<Fingerprint /> Sign in with a passkey
			</Button>
		</div>
	{/if}
{/if}
