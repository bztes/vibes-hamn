<script lang="ts" module>
	import { DEFAULT_RETENTION } from './restic';

	export interface RepositoryValues {
		/** folder on this host or restic repository string */
		repository: string;
		/** credentials of a rest: repository */
		restUser: string;
		restPassword: string;
		/** encrypts the repository */
		password: string;
		/** `KEY=value` lines, e.g. credentials of S3 */
		env: string;
		keepDaily: number;
		keepWeekly: number;
		keepMonthly: number;
		/** the repository refuses deletes: no retention and no prune */
		appendOnly: boolean;
	}

	export const blankRepository = (): RepositoryValues => ({
		repository: '',
		restUser: '',
		restPassword: '',
		password: '',
		env: '',
		...DEFAULT_RETENTION,
		appendOnly: false
	});
</script>

<script lang="ts">
	import { CircleCheck } from '@lucide/svelte';
	import Field from '#lib/components/ui/Field.svelte';
	import Alert from '#lib/components/ui/Alert.svelte';
	import Input from '#lib/components/ui/Input.svelte';
	import Switch from '#lib/components/ui/Switch.svelte';
	import CodeEditor from '#lib/components/ui/CodeEditor.svelte';
	import { parseEnv, parseRepository } from './restic';

	let { values = $bindable() }: { values: RepositoryValues } = $props();

	const info = $derived(parseRepository(values.repository));
	const rest = $derived(info?.backend === 'rest');
	const envProblem = $derived(parseEnv(values.env).problem);
</script>

<div class="grid gap-5">
	<div class="grid gap-5 md:grid-cols-2">
		<Field label="Repository" for="restic-repository">
			<Input
				id="restic-repository"
				bind:value={values.repository}
				placeholder="/srv/backups/restic"
				aria-invalid={!!info?.problem}
				aria-describedby="restic-repository-info"
				spellcheck={false}
				mono
			/>
			{#snippet hint()}
				<p id="restic-repository-info" class="text-xs">
					{#if !info}
						<span class="text-zinc-500">
							A folder on this host or any restic repository, e.g. rest:https://…, s3:…, b2:…,
							sftp:…
						</span>
					{:else if info.problem}
						<span class="text-red-600 dark:text-red-400">{info.problem}</span>
					{:else}
						<span class="flex items-start gap-1.5 text-zinc-600 dark:text-zinc-400">
							<CircleCheck class="mt-px size-3.5 shrink-0 text-emerald-500" />
							<span>
								<span class="font-medium text-zinc-700 dark:text-zinc-300">{info.label}</span>
								<code class="font-mono break-all">{info.location}</code>
							</span>
						</span>
					{/if}
				</p>
			{/snippet}
		</Field>
		<Field label="Repository password" hint="Encrypts the repository." for="restic-password">
			<Input
				id="restic-password"
				bind:value={values.password}
				required
				type="password"
				autocomplete="new-password"
			/>
		</Field>
		{#if rest}
			<Field
				label="REST server username"
				hint="Leave empty if the server runs without --htpasswd-file"
				for="restic-rest-user"
			>
				<Input
					id="restic-rest-user"
					bind:value={values.restUser}
					autocomplete="off"
					spellcheck={false}
				/>
			</Field>
			<Field label="REST server password" for="restic-rest-password">
				<Input
					id="restic-rest-password"
					bind:value={values.restPassword}
					type="password"
					autocomplete="new-password"
				/>
			</Field>
		{/if}
	</div>

	{#if info && !rest && info.backend !== 'local'}
		<Field
			label="Environment"
			hint="Credentials of the repository, one KEY=value per line, e.g. AWS_ACCESS_KEY_ID or B2_ACCOUNT_KEY."
		>
			<CodeEditor
				bind:value={values.env}
				language="text"
				minLines={3}
				maxLines={8}
				placeholder="AWS_ACCESS_KEY_ID=…&#10;AWS_SECRET_ACCESS_KEY=…"
			/>
			{#if envProblem}
				<p class="text-xs text-red-600 dark:text-red-400">{envProblem}</p>
			{/if}
		</Field>
	{/if}

	<Switch
		bind:checked={values.appendOnly}
		label="Append-only repository"
		description="The repository refuses deletes, e.g. rest-server --append-only. Old snapshots are then neither forgotten nor pruned by Hamn — do that with full access to the repository."
	/>

	{#if !values.appendOnly}
		<div class="grid gap-5 sm:grid-cols-3">
			<Field label="Keep daily" for="restic-daily">
				<Input id="restic-daily" bind:value={values.keepDaily} type="number" min="0" />
			</Field>
			<Field label="Keep weekly" for="restic-weekly">
				<Input id="restic-weekly" bind:value={values.keepWeekly} type="number" min="0" />
			</Field>
			<Field label="Keep monthly" for="restic-monthly">
				<Input id="restic-monthly" bind:value={values.keepMonthly} type="number" min="0" />
			</Field>
		</div>
	{/if}

	<Alert size="sm">
		Keep a copy of the password somewhere else. Without it the backups can't be restored — also not
		when Hamn's data folder is lost.
	</Alert>
</div>
