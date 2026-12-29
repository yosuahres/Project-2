// Sign-in for staff. Supabase Auth checks the password; the menu_admins table decides who may use
// the admin, and delivery_runners who may deliver. A login that signs in but is in neither is
// signed straight back out.
import { shallowRef } from 'vue'
import { supabase } from '@/lib/supabase'

// The admin who is signed in, for the sidebar's user menu. Null when nobody is.
export const adminUser = shallowRef(null)
// The runner who is signed in, as { id, name }. Null when nobody is, or they don't deliver.
export const runner = shallowRef(null)

export class NotStaffError extends Error {
  constructor() {
    super('This account has not been given access.')
    this.name = 'NotStaffError'
  }
}

// Each table's policy lets a login see its own row, so this finds one row or none. Asked once per
// login and then remembered, so moving between pages costs no request.
const rememberedRows = new Map()

const findOwnRow = async (table, columns, userId) => {
  const key = `${table}:${userId}`
  if (rememberedRows.has(key)) return rememberedRows.get(key)
  const { data, error } = await supabase
    .from(table)
    .select(columns)
    .eq('user_id', userId)
    .maybeSingle()
  if (error) throw error
  rememberedRows.set(key, data)
  return data
}

const checkAdmin = async (user) => {
  const row = user && (await findOwnRow('menu_admins', 'user_id', user.id))
  adminUser.value = row ? user : null
  return adminUser.value
}

const checkRunner = async (user) => {
  const row = user && (await findOwnRow('delivery_runners', 'user_id, name', user.id))
  runner.value = row ? { id: user.id, name: row.name } : null
  return runner.value
}

const getSignedInUser = async () => {
  if (!supabase) return null
  const { data } = await supabase.auth.getSession()
  return data.session?.user ?? null
}

export const signIn = async (email, password) => {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password })
  if (error) throw error
  if (!(await checkAdmin(data.user)) && !(await checkRunner(data.user))) {
    await signOut()
    throw new NotStaffError()
  }
}

export const signOut = async () => {
  rememberedRows.clear()
  adminUser.value = null
  runner.value = null
  await supabase.auth.signOut()
}

// Router guard: admin pages need an admin and the delivery page a runner. Someone signed in who
// opens the other's page, or the login page, is sent to their own.
export const staffGuard = async (to) => {
  const needsAdmin = to.matched.some((record) => record.meta.requiresAdmin)
  const needsRunner = to.matched.some((record) => record.meta.requiresRunner)
  const isLoginPage = to.name === 'admin-login'
  if (!needsAdmin && !needsRunner && !isLoginPage) return true

  const user = await getSignedInUser().catch(() => null)
  const isAdmin = () => checkAdmin(user).catch(() => null)
  const isRunner = () => checkRunner(user).catch(() => null)

  if (needsRunner) {
    if (await isRunner()) return true
    if (await isAdmin()) return { name: 'admin-orders' }
  } else {
    if (await isAdmin()) return needsAdmin ? true : { name: 'admin-orders' }
    if (await isRunner()) return { name: 'delivery' }
  }
  return isLoginPage ? true : { name: 'admin-login', query: { next: to.fullPath } }
}
