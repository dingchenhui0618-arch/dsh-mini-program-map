function goAbout() {
  wx.navigateTo({ url: '/packageA/pages/about/index' })
}

module.exports = {
  goAbout: goAbout,
}
