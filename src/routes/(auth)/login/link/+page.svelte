<script lang="ts">
	import { LogIn } from '@lucide/svelte';
	import { page } from '$app/state';
	import { useLoginLink } from '#lib/remote/auth.remote.js';
	import Alert from '#lib/components/ui/Alert.svelte';
	import Button from '#lib/components/ui/Button.svelte';

	const token = $derived(page.url.searchParams.get('token') ?? '');
</script>

<svelte:head><title>Sign in · Hamn</title></svelte:head>

<!-- a button instead of signing in right away: mail scanners open links too -->
<h1 class="text-lg font-semibold">Sign in to Hamn</h1>
<p class="mt-1 mb-6 text-sm text-zinc-500">Continue to sign in with your sign-in link.</p>

<form {...useLoginLink} class="grid gap-4">
	<input {...useLoginLink.fields.token.as('hidden', token)} />
	{#each useLoginLink.fields.allIssues() ?? [] as issue (issue.message)}
		<Alert tone="danger" size="sm">{issue.message}</Alert>
	{/each}
	<Button type="submit" variant="primary" class="w-full" loading={!!useLoginLink.pending}>
		<LogIn /> Sign in
	</Button>
</form>

<p class="mt-4 text-center text-sm">
	<a href="/login" class="text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"
		>Ask for a new link</a
	>
</p>
