<script lang="ts">
	import {
		Fingerprint,
		LogIn,
		Mail,
		Plug,
		Save,
		ShieldCheck,
		ShieldOff,
		Trash,
		UserPlus
	} from '@lucide/svelte';
	import { getMe } from '#lib/remote/auth.remote.js';
	import {
		addRegistry,
		getRegistries,
		getSettings,
		getSmtp,
		removeRegistry,
		saveSettings,
		saveSmtp,
		verifySmtp
	} from '#lib/remote/settings.remote.js';
	import {
		createUser,
		deleteUser,
		listUsers,
		resetPasskeys,
		setEmail,
		setRole
	} from '#lib/remote/users.remote.js';
	import { getSystemInfo } from '#lib/remote/projects.remote.js';
	import Badge from '#lib/components/ui/Badge.svelte';
	import ErrorOutput from '#lib/components/ui/ErrorOutput.svelte';
	import PageHeader from '#lib/components/ui/PageHeader.svelte';
	import Button from '#lib/components/ui/Button.svelte';
	import Card from '#lib/components/ui/Card.svelte';
	import Dialog from '#lib/components/ui/Dialog.svelte';
	import Field from '#lib/components/ui/Field.svelte';
	import Input from '#lib/components/ui/Input.svelte';
	import Select from '#lib/components/ui/Select.svelte';
	import Switch from '#lib/components/ui/Switch.svelte';
	import { confirm } from '#lib/components/ui/confirm.svelte.js';
	import { toast } from '#lib/components/ui/toast.svelte.js';
	import { ago } from '#lib/format.js';

	const me = $derived(await getMe());
	const settings = $derived(await getSettings());
	const users = $derived(await listUsers());
	const info = $derived(await getSystemInfo());
	const smtpSaved = $derived(await getSmtp());

	// editable copy, reset whenever the saved value changes
	const smtp = $derived.by(() => {
		const form = $state(
			smtpSaved
				? { ...smtpSaved, username: smtpSaved.username ?? '' }
				: { host: '', port: 465, secure: true, username: '', password: '', from: '' }
		);
		return form;
	});
	let smtpBusy = $state<'save' | 'verify' | 'remove' | null>(null);

	async function smtpAction(kind: 'save' | 'verify' | 'remove') {
		smtpBusy = kind;
		try {
			if (kind === 'verify') {
				await verifySmtp($state.snapshot(smtp));
				toast.success('Connected to the mail server');
			} else if (kind === 'save') {
				await saveSmtp($state.snapshot(smtp));
				toast.success('Mail server saved');
			} else {
				if (
					!(await confirm({
						title: 'Remove mail server?',
						description: 'Email notifications of all users stop working.',
						confirmLabel: 'Remove',
						danger: true
					}))
				)
					return;
				await saveSmtp(null);
				toast.success('Mail server removed');
			}
		} catch (e) {
			toast.error(kind === 'verify' ? 'Connection failed' : 'Could not save mail server', e);
		} finally {
			smtpBusy = null;
		}
	}

	const registries = $derived(await getRegistries());
	const emptyRegistry = () => ({ registry: '', username: '', password: '' });
	let registry = $state(emptyRegistry());
	let registryBusy = $state(false);

	async function loginRegistry() {
		registryBusy = true;
		try {
			await addRegistry($state.snapshot(registry));
			toast.success(`Logged in to ${registry.registry}`);
			registry = emptyRegistry();
		} catch (e) {
			toast.error('Login failed', e);
		} finally {
			registryBusy = false;
		}
	}

	async function logoutRegistry(name: string) {
		if (
			!(await confirm({
				title: `Log out of ${name}?`,
				description: 'Pulls and update checks of private images from this registry stop working.',
				confirmLabel: 'Log out',
				danger: true
			}))
		)
			return;
		try {
			await removeRegistry(name);
			toast.success(`Logged out of ${name}`);
		} catch (e) {
			toast.error('Could not log out', e);
		}
	}

	let emailFor = $state<{ id: string; username: string } | null>(null);
	let emailOpen = $state(false);
	let newEmail = $state('');

	async function changeRole(id: string, role: 'admin' | 'user') {
		try {
			await setRole({ id, role });
			toast.success('Role updated');
		} catch (e) {
			toast.error('Could not change role', e);
		}
	}

	async function remove(id: string, username: string) {
		if (!(await confirm({ title: `Delete ${username}?`, confirmLabel: 'Delete', danger: true })))
			return;
		try {
			await deleteUser(id);
			toast.success('User deleted');
		} catch (e) {
			toast.error('Could not delete user', e);
		}
	}

	async function removePasskeys(id: string, username: string) {
		const ok = await confirm({
			title: `Remove all passkeys of ${username}?`,
			description: 'They are logged out and can sign in again with an email link.',
			confirmLabel: 'Remove',
			danger: true
		});
		if (!ok) return;
		try {
			await resetPasskeys(id);
			toast.success(`Passkeys of ${username} removed`);
		} catch (e) {
			toast.error('Could not remove passkeys', e);
		}
	}

	function editEmail(u: { id: string; username: string; email: string }) {
		emailFor = u;
		newEmail = u.email;
		emailOpen = true;
	}

	async function saveEmail() {
		if (!emailFor) return;
		try {
			await setEmail({ id: emailFor.id, email: newEmail });
			toast.success(`Email of ${emailFor.username} changed`);
			emailOpen = false;
		} catch (e) {
			toast.error('Could not change email', e);
		}
	}
</script>

<svelte:head><title>Settings · Hamn</title></svelte:head>

<PageHeader title="Settings">
	{#snippet description()}
		Stored in <code class="font-mono text-xs">config.json</code> in the data folder — not in the database.
	{/snippet}
</PageHeader>

<div class="mt-8 grid gap-6">
	<Card title="General">
		<form
			{...saveSettings.enhance(async ({ submit }) => {
				if (await submit()) toast.success('Settings saved');
			})}
			class="grid gap-5"
		>
			<div class="grid gap-1.5 text-sm">
				<p class="font-medium">Projects folder</p>
				<code class="font-mono text-xs">{settings.projectsRoot}</code>
				<p class="text-xs text-zinc-500">
					Set with the <code class="font-mono">PROJECTS_ROOT</code> environment variable. Every sub folder
					with a compose file is a project.
				</p>
			</div>
			<div class="grid gap-5 sm:grid-cols-2">
				<Field
					label="Update check interval (hours)"
					hint="0 disables the scheduled check{settings.lastFullCheck
						? ` · last check ${ago(settings.lastFullCheck)}`
						: ''}"
					issues={saveSettings.fields.updateCheckIntervalHours.issues()}
				>
					<Input
						{...saveSettings.fields.updateCheckIntervalHours.as(
							'number',
							settings.updateCheckIntervalHours
						)}
						min="0"
						step="1"
					/>
				</Field>
			</div>
			<Switch
				{...saveSettings.fields.pruneImagesAfterUpdate.as(
					'checkbox',
					settings.pruneImagesAfterUpdate
				)}
				label="Remove old images after updates"
				description="Deletes the previous image version once the update succeeded and nothing uses it anymore."
			/>
			<div class="flex justify-end border-t border-zinc-100 pt-4 dark:border-zinc-800/60">
				<Button type="submit" variant="primary" loading={!!saveSettings.pending}
					><Save /> Save settings</Button
				>
			</div>
		</form>
	</Card>

	<Card
		title="Email (SMTP)"
		description="Mail server for email notifications. Each user picks their own recipients and events under Notifications."
	>
		<div class="grid gap-4 sm:grid-cols-[1fr_8rem]">
			<Field label="SMTP host"
				><Input bind:value={smtp.host} placeholder="smtp.example.com" /></Field
			>
			<Field label="Port"
				><Input
					bind:value={smtp.port}
					oninput={() => {
						// the usual pairing: 465 = TLS, 587 = STARTTLS
						if (smtp.port === 465) smtp.secure = true;
						else if (smtp.port === 587) smtp.secure = false;
					}}
					type="number"
				/></Field
			>
			<div class="grid gap-4 sm:col-span-2 sm:grid-cols-2">
				<Field label="Username" hint="Optional"
					><Input bind:value={smtp.username} autocomplete="off" /></Field
				>
				<Field label="Password"
					><Input bind:value={smtp.password} type="password" autocomplete="new-password" /></Field
				>
			</div>
			<Field label="From"
				><Input bind:value={smtp.from} placeholder="Hamn <hamn@example.com>" /></Field
			>
			<Field
				label="Encryption"
				hint={smtp.secure
					? 'Encrypted from the first byte.'
					: 'Starts in plain text and switches to TLS before signing in (required with a username).'}
			>
				<Select
					bind:value={
						() => (smtp.secure ? 'tls' : 'starttls'),
						(v) => {
							smtp.secure = v === 'tls';
							smtp.port = smtp.secure ? 465 : 587;
						}
					}
				>
					<option value="tls">TLS (port 465)</option>
					<option value="starttls">STARTTLS (port 587)</option>
				</Select>
			</Field>
		</div>
		<div
			class="mt-5 flex flex-wrap justify-end gap-2 border-t border-zinc-100 pt-4 dark:border-zinc-800/60"
		>
			{#if smtpSaved}
				<Button
					variant="danger-ghost"
					class="mr-auto"
					loading={smtpBusy === 'remove'}
					onclick={() => smtpAction('remove')}><Trash /> Remove</Button
				>
			{/if}
			<Button variant="ghost" loading={smtpBusy === 'verify'} onclick={() => smtpAction('verify')}
				><Plug /> Test connection</Button
			>
			<Button variant="primary" loading={smtpBusy === 'save'} onclick={() => smtpAction('save')}
				><Save /> Save mail server</Button
			>
		</div>
	</Card>

	<Card
		title="Registries"
		description="Logins for private images, used for pulls and update checks. Stored by docker login in docker/config.json in the data folder."
		flush
	>
		{#if registries.length}
			<div class="divide-y divide-zinc-100 dark:divide-zinc-800/60">
				{#each registries as r (r.registry)}
					<div class="flex flex-wrap items-center gap-3 px-5 py-3">
						<div class="min-w-0 flex-1">
							<p class="font-mono text-sm font-medium">{r.registry}</p>
							<p class="text-xs text-zinc-500">
								{r.username ? `as ${r.username}` : 'credentials kept by a credential helper'}
							</p>
						</div>
						<Button
							size="icon-sm"
							variant="danger-ghost"
							title="Log out"
							onclick={() => logoutRegistry(r.registry)}><Trash /></Button
						>
					</div>
				{/each}
			</div>
		{:else}
			<p class="px-5 py-4 text-sm text-zinc-500">No registry logins yet — public images only.</p>
		{/if}
		<form
			onsubmit={(e) => {
				e.preventDefault();
				void loginRegistry();
			}}
			class="grid items-start gap-3 border-t border-zinc-200 bg-zinc-50/50 p-5 sm:grid-cols-[1fr_1fr_1fr_auto] dark:border-zinc-800 dark:bg-zinc-900/30"
		>
			<Input bind:value={registry.registry} placeholder="Registry, e.g. ghcr.io" size="sm" />
			<Input bind:value={registry.username} placeholder="Username" size="sm" autocomplete="off" />
			<Input
				bind:value={registry.password}
				type="password"
				placeholder="Password or token"
				size="sm"
				autocomplete="new-password"
			/>
			<Button
				type="submit"
				size="sm"
				variant="secondary"
				loading={registryBusy}
				disabled={!registry.registry || !registry.username || !registry.password}
				><LogIn /> Log in</Button
			>
		</form>
	</Card>

	<Card title="Users" description="Signup is closed — new users can only be created here." flush>
		<div class="divide-y divide-zinc-100 dark:divide-zinc-800/60">
			{#each users as u (u.id)}
				<div class="flex flex-wrap items-center gap-3 px-5 py-3">
					<div
						class="grid size-8 place-items-center rounded-full bg-zinc-100 text-xs font-semibold uppercase dark:bg-zinc-800"
					>
						{u.username.slice(0, 2)}
					</div>
					<div class="min-w-0 flex-1">
						<p class="text-sm font-medium">
							{u.username}
							{#if u.id === me?.id}<span class="text-zinc-500">(you)</span>{/if}
							{#if u.passkeys}<Badge tone="success" class="ml-1"
									><Fingerprint />{u.passkeys}
									{u.passkeys === 1 ? 'passkey' : 'passkeys'}</Badge
								>{/if}
						</p>
						<p class="truncate text-xs text-zinc-500">
							{u.email} · created {ago(u.createdAt)}
						</p>
					</div>
					<div class="w-28">
						<Select
							size="sm"
							value={u.role}
							onchange={(e) => changeRole(u.id, e.currentTarget.value as 'admin' | 'user')}
						>
							<option value="admin">Admin</option>
							<option value="user">User</option>
						</Select>
					</div>
					<Button size="icon-sm" variant="ghost" title="Change email" onclick={() => editEmail(u)}
						><Mail /></Button
					>
					{#if u.passkeys}
						<Button
							size="icon-sm"
							variant="ghost"
							title="Remove all passkeys"
							onclick={() => removePasskeys(u.id, u.username)}><ShieldOff /></Button
						>
					{/if}
					<Button
						size="icon-sm"
						variant="danger-ghost"
						title="Delete user"
						disabled={u.id === me?.id}
						onclick={() => remove(u.id, u.username)}><Trash /></Button
					>
				</div>
			{/each}
		</div>
		<form
			{...createUser.enhance(async ({ element, submit }) => {
				if (await submit()) {
					element.reset();
					toast.success('User created');
				}
			})}
			class="grid items-start gap-3 border-t border-zinc-200 bg-zinc-50/50 p-5 sm:grid-cols-[1fr_1fr_8rem_auto] dark:border-zinc-800 dark:bg-zinc-900/30"
		>
			<Field issues={createUser.fields.username.issues()}>
				<Input
					{...createUser.fields.username.as('text')}
					placeholder="Username"
					size="sm"
					autocomplete="off"
				/>
			</Field>
			<Field issues={createUser.fields.email.issues()}>
				<Input
					{...createUser.fields.email.as('email')}
					placeholder="Email"
					size="sm"
					autocomplete="off"
				/>
			</Field>
			<Select {...createUser.fields.role.as('select')} size="sm">
				<option value="user">User</option>
				<option value="admin">Admin</option>
			</Select>
			<Button type="submit" size="sm" variant="secondary" loading={!!createUser.pending}
				><UserPlus /> Add user</Button
			>
		</form>
	</Card>

	<Card title="System">
		<dl class="grid gap-4 text-sm sm:grid-cols-3 lg:grid-cols-5">
			<div>
				<dt class="text-xs text-zinc-500">Hamn</dt>
				<dd class="mt-0.5 font-medium">{__APP_VERSION__}</dd>
			</div>
			<div>
				<dt class="text-xs text-zinc-500">Docker engine</dt>
				<dd class="mt-0.5 font-medium">
					{#if info.dockerOk}{info.version.server}{:else}<Badge tone="danger">not reachable</Badge
						>{/if}
				</dd>
			</div>
			<div>
				<dt class="text-xs text-zinc-500">Compose</dt>
				<dd class="mt-0.5 font-medium">{info.version.compose || '—'}</dd>
			</div>
			<div>
				<dt class="text-xs text-zinc-500">Containers</dt>
				<dd class="mt-0.5 font-medium">{info.running} running / {info.containers}</dd>
			</div>
			<div>
				<dt class="text-xs text-zinc-500">Hamn project</dt>
				<dd class="mt-0.5 font-medium">
					{#if info.self}<span class="inline-flex items-center gap-1"
							><ShieldCheck class="size-4 text-emerald-500" />{info.self}</span
						>{:else}<span class="text-zinc-500">not running in docker</span>{/if}
				</dd>
			</div>
		</dl>
		{#if info.dockerError}
			<ErrorOutput class="mt-4" text={info.dockerError} />
		{/if}
	</Card>
</div>

<Dialog
	bind:open={emailOpen}
	title="Email of {emailFor?.username}"
	description="Their sign-in links go here. They are signed out on all devices."
	size="sm"
>
	<Input bind:value={newEmail} type="email" placeholder="name@example.com" autocomplete="off" />
	{#snippet footer()}
		<Button variant="ghost" onclick={() => (emailOpen = false)}>Cancel</Button>
		<Button variant="primary" disabled={!newEmail.includes('@')} onclick={saveEmail}>Save</Button>
	{/snippet}
</Dialog>
