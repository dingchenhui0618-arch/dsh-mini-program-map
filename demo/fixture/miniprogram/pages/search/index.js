Page({
  onLoad: function () {
    wx.navigateTo({ url: '/pages/detail/index' })
    var target = 'detail'
    wx.navigateTo({ url: '/pages/' + target + '/index' })
  },
})
